import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { createMap, updateMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { getPublishedView, resetPublishCache } from "./publish-service";
import type { PublicationSettings } from "./reader-choices";

/**
 * What an owner chooses for the readers of a map belongs to the map: it can be
 * read and saved before there is a link, a publication takes it where the call
 * states nothing, and Unpublish ends the link and leaves it.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, id: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "reader-choices-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetPublishCache();
  id = createMap(testAccountScope(undefined, "ada"), "Harbour").id;
});
afterEach(async () => {
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

const ALL = { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true };
type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
const editRevision = () => readDocumentRevision({ kind: "map", id })!.editRevision!;
async function call<T>(lane: "publish" | "publish/settings", method: string, body?: unknown, headers: Record<string, string> = {}) {
  const load = lane === "publish" ? import("@/app/api/maps/[id]/publish/route") : import("@/app/api/maps/[id]/publish/settings/route");
  const request = testAccountRequest(new Request(`http://instance.test/api/maps/${id}/${lane}`, { method, headers,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) }), undefined, "ada");
  const response = await ((await load) as unknown as Record<string, Handler>)[method](request, { params: Promise.resolve({ id }) });
  return { status: response.status, body: (response.status === 204 ? null : await response.json()) as T };
}
const settings = async () => (await call<PublicationSettings>("publish/settings", "GET")).body;
type Refused = { error: { code: string; message: string } };
const save = (change: object, settingsRevision: unknown, headers?: Record<string, string>) => call<PublicationSettings & Refused>("publish/settings", "PATCH", { ...change, settingsRevision }, headers);
const publish = async (body: object = {}) => (await call<{ token: string }>("publish", "POST", body, { "X-Edit-Revision": editRevision() })).body.token;
const unpublish = async () => { expect((await call("publish", "DELETE", undefined, { "X-Edit-Revision": editRevision() })).status).toBe(200); };
const page = async (token: string) => { const view = await getPublishedView(token, Date.now()); return view && { theme: view.theme, viewerControls: view.viewerControls }; };

describe("the settings of a map that is not published", () => {
  it("say what is not chosen yet, and what was saved, and the map stays private", async () => {
    const first = await settings();
    expect(first).toMatchObject({ published: false, theme: null, viewerControls: ALL });
    const saved = await save({ viewerControls: { tilt: false, coords: false } }, first.revision);
    expect([saved.status, saved.body]).toMatchObject([200, { published: false, theme: null, viewerControls: { ...ALL, tilt: false, coords: false } }]);
    const both = await save({ theme: "light" }, saved.body.revision);
    expect(both.body).toMatchObject({ theme: "light", viewerControls: { ...ALL, tilt: false, coords: false } });
    expect(await settings()).toEqual(both.body);
    expect((await call("publish", "GET")).status).toBe(204);
    expect(metadataDb().prepare("SELECT publish_token, published_at FROM maps WHERE id = ?").get(id)).toEqual({ publish_token: null, published_at: null });
  });

  it("are used by a publication that states none of them, and each stated one wins alone", async () => {
    await save({ theme: "light", viewerControls: { basemap: false } }, (await settings()).revision);
    expect(await page(await publish())).toEqual({ theme: "light", viewerControls: { ...ALL, basemap: false } });
    await unpublish();
    expect(await page(await publish({ theme: "dark" }))).toEqual({ theme: "dark", viewerControls: { ...ALL, basemap: false } });
    await unpublish();
    expect(await page(await publish({ viewerControls: { fit: false } }))).toEqual({ theme: "dark", viewerControls: { ...ALL, fit: false } });
  });

  it("stay after Unpublish, which ends the link; publishing again makes a new one with them", async () => {
    const link = await publish({ theme: "light", viewerControls: { tilt: false } });
    await unpublish();
    expect(await page(link)).toBeNull();
    expect(await settings()).toMatchObject({ published: false, theme: "light", viewerControls: { ...ALL, tilt: false } });
    const next = await publish();
    expect(next).not.toBe(link);
    expect([await page(link), await page(next)]).toEqual([null, { theme: "light", viewerControls: { ...ALL, tilt: false } }]);
  });
});

describe("a save", () => {
  it("is refused when somebody saved, published or unpublished in between, and changes nothing", async () => {
    const shown = (await settings()).revision;
    const kept = (await save({ theme: "light" }, shown)).body;
    const refused = await save({ theme: "dark" }, shown);
    expect([refused.status, refused.body.error]).toEqual([409, { code: "settings_changed", message: "The choices for readers changed since you read them. Nothing was saved or published. Read them again." }]);
    expect(await settings()).toEqual(kept);
    const link = await publish();
    expect((await save({ theme: "dark" }, kept.revision)).status).toBe(409);
    expect((await page(link))!.theme).toBe("light");
    const live = (await settings()).revision;
    await unpublish();
    expect((await save({ theme: "dark" }, live)).status).toBe(409);
    expect(await settings()).toMatchObject({ published: false, theme: "light" });
  });

  it("reaches the page of a published map under the link it has, and says the map's new revision", async () => {
    const link = await publish(), before = await settings();
    expect(before).toMatchObject({ published: true, theme: "dark", viewerControls: ALL, editRevision: editRevision() });
    const saved = (await save({ viewerControls: { coords: false } }, before.revision)).body;
    expect(saved).toMatchObject({ published: true, theme: "dark", editRevision: editRevision() });
    expect(saved.editRevision).not.toBe(before.editRevision);
    expect(await page(link)).toEqual({ theme: "dark", viewerControls: { ...ALL, coords: false } });
    const same = (await save({ theme: "dark" }, saved.revision)).body;
    expect(same).toEqual(saved);
  });

  it.each([["before the map is published", false], ["on a published map", true]])("leaves each control it does not name as it was, %s", async (_, live) => {
    const link = live ? await publish() : null;
    await save({ viewerControls: { tilt: false, coords: false } }, (await settings()).revision);
    const one = (await save({ viewerControls: { fit: false } }, (await settings()).revision)).body;
    expect(one.viewerControls).toEqual({ ...ALL, tilt: false, coords: false, fit: false });
    const back = (await save({ viewerControls: { coords: true } }, one.revision)).body;
    expect(back.viewerControls).toEqual({ ...ALL, tilt: false, fit: false });
    expect((await save({ viewerControls: {} }, back.revision)).body).toEqual(back);
    if (link) expect((await page(link))!.viewerControls).toEqual(back.viewerControls);
    // A publish call states the whole set, as it always did.
    expect((await page(await publish({ viewerControls: { basemap: false } })))!.viewerControls).toEqual({ ...ALL, basemap: false });
  });

  it("takes what a publish call takes and nothing else", async () => {
    const { revision } = await settings();
    for (const [body, message] of [
      ["{", "The request body must be JSON."], ["[]", "The request body must be a JSON object."],
      ["", "Read these settings first, then send their revision as settingsRevision."],
      [{ theme: "light" }, "Read these settings first, then send their revision as settingsRevision."],
      [{ theme: "blue", settingsRevision: revision }, `The "theme" field accepts "light" or "dark".`],
      [{ viewerControls: { zoom: false }, settingsRevision: revision }, `The "viewerControls" field accepts tilt, fit, tooltips, tooltipButton, basemap, coords; not zoom.`],
      [{ Theme: "light", settingsRevision: revision }, "The request body accepts theme, viewerControls, settingsRevision; not Theme."],
    ] as const) expect(await call("publish/settings", "PATCH", body)).toEqual({ status: 400, body: { error: { code: "invalid_request", message } } });
    // The light and dark button that pages once had says nothing of the others.
    expect((await save({ viewerControls: { tilt: false } }, revision)).status).toBe(200);
    const after = await settings();
    expect((await save({ viewerControls: { theme: false } }, after.revision)).body).toEqual(after);
  });
});

describe("a publication that names the choices it was made from", () => {
  const ask = (body: object, revision = editRevision()) => call<{ token: string } & Refused>("publish", "POST", body, { "X-Edit-Revision": revision });
  const refused = (code: string) => ({ status: 409, body: { error: expect.objectContaining({ code }) } });

  it("goes out while they are the ones the map has, and not when others were saved since", async () => {
    const shown = (await settings()).revision;
    await save({ viewerControls: { coords: false } }, shown);
    expect(await ask({ settingsRevision: shown })).toMatchObject(refused("settings_changed"));
    // A mode that goes along would have been put over one chosen since.
    const { revision } = (await save({ theme: "dark" }, (await settings()).revision)).body;
    expect(await ask({ theme: "light", settingsRevision: shown })).toMatchObject(refused("settings_changed"));
    expect(await settings()).toMatchObject({ published: false, theme: "dark", viewerControls: { ...ALL, coords: false }, revision });
    expect((await call("publish", "GET")).status).toBe(204);
    const out = await ask({ settingsRevision: revision });
    expect([out.status, await page(out.body.token)]).toEqual([201, { theme: "dark", viewerControls: { ...ALL, coords: false } }]);
  });

  it("changes nothing on a published map either, and says a stale map first", async () => {
    const before = editRevision(), link = await publish({ theme: "light" }), live = (await settings()).revision;
    await save({ viewerControls: { tilt: false } }, live);
    const now = await settings();
    expect(await ask({ viewerControls: { fit: false }, settingsRevision: live })).toMatchObject(refused("settings_changed"));
    expect(await ask({ settingsRevision: live }, before)).toMatchObject(refused("stale_revision"));
    expect([await settings(), await page(link)]).toEqual([now, { theme: "light", viewerControls: { ...ALL, tilt: false } }]);
    expect((await ask({ theme: "dark", settingsRevision: now.revision })).body.token).toBe(link);
  });

  it("takes the revision as the settings gave it, and without one publishes what is saved, as before", async () => {
    for (const settingsRevision of ["", 5, null]) expect(await ask({ settingsRevision })).toEqual({ status: 400,
      body: { error: { code: "invalid_request", message: 'The "settingsRevision" field takes the revision that came with the settings.' } } });
    await save({ theme: "light" }, (await settings()).revision);
    expect(await page((await ask({})).body.token)).toEqual({ theme: "light", viewerControls: ALL });
  });
});

describe("a save by somebody who holds the map as well", () => {
  it("is refused on an outdated map, so that the map's next revision hides nobody's change", async () => {
    const link = await publish(), held = editRevision(), { revision } = await settings();
    updateMap(testAccountScope(undefined, "ada"), id, { name: "Harbour plan" }, { expectedRevision: held });
    const stale = await save({ viewerControls: { fit: false } }, revision, { "X-Edit-Revision": held });
    expect([stale.status, stale.body.error.code, (await page(link))!.viewerControls]).toEqual([409, "stale_revision", ALL]);
    const saved = await save({ viewerControls: { fit: false } }, revision, { "X-Edit-Revision": editRevision() });
    expect([saved.status, saved.body.editRevision]).toEqual([200, editRevision()]);
  });
});

describe("a store from before the settings outlived the link", () => {
  const cases: [stored: [string | null, string | null], page: object][] = [
    [[null, null], { theme: "dark", viewerControls: ALL }],
    [["light", null], { theme: "light", viewerControls: ALL }],
    [["dark", '{"tilt":false}'], { theme: "dark", viewerControls: { ...ALL, tilt: false } }],
    [["light", '{"tilt":false,"fit":true,"theme":true,"basemap":true,"coords":true}'], { theme: "light", viewerControls: { ...ALL, tilt: false } }],
    [["dark", JSON.stringify(Object.fromEntries(Object.keys(ALL).map((key) => [key, false])))],
      { theme: "dark", viewerControls: { tilt: false, fit: false, tooltips: false, tooltipButton: false, basemap: false, coords: false } }],
    [["dark", "not JSON"], { theme: "dark", viewerControls: ALL }],
  ];
  it.each(cases)("shows every page as it was: %j", async ([theme, controls], shown) => {
    metadataDb().prepare("UPDATE maps SET publish_token = 'an-earlier-link', published_at = '2026-01-01T00:00:00.000Z', published_theme = ?, viewer_controls = ? WHERE id = ?")
      .run(theme, controls, id);
    expect(await page("an-earlier-link")).toEqual(shown);
    expect(await settings()).toMatchObject({ published: true, ...shown });
    await unpublish();
    expect(await page(await publish())).toEqual(shown);
  });
  it("publishes a map that was unpublished then as a first one: dark, with every control", async () => {
    expect(await page(await publish())).toEqual({ theme: "dark", viewerControls: ALL });
  });
});
