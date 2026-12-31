import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGrounding } from "@/lib/assistant/grounding";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { buildOpenApiDocument } from "@/lib/api/openapi";
import { resetQueryInstance } from "@/lib/duckdb";
import { extractArchive } from "@/lib/ingest/container";
import { createLayer } from "@/lib/layer-service";
import { createMap, updateMap } from "@/lib/map-service";
import { getAccount } from "@/lib/metadata/accounts";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { resetPublishCache } from "./publish-service";
import type { PublicationSettings } from "./reader-choices";

/**
 * What an owner chose for a map's readers is the owner's alone while the map
 * is not published. Pat owns project P; Ada, an editor, owns the map in it, Ed
 * edits it, Vi looks at it, and Out reaches nothing.
 *
 * Nobody but Ada is told of a choice, by any answer that carries the map: what
 * the others read before she chose and after it is the same to the letter,
 * revisions and dates included, so not even that she chose something shows.
 * And nothing they do to the map takes her choices along or away.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, id: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "reader-choices-private-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetPublishCache();
  for (const account of ["pat", "ada", "ed", "vi", "out", "admin"]) testAccountScope(undefined, account);
  metadataDb().prepare("UPDATE accounts SET is_admin = 1 WHERE id = 'admin'").run();
  shareProject("pat", "P", [["ada", "editor"], ["ed", "editor"], ["vi", "viewer"]]);
  const ada = testAccountScope(undefined, "ada");
  id = createMap(ada, "Harbour", "P").id;
  await createLayer(ada, id, { name: "Berths", sql: "SELECT 1 AS berth, ST_Point(8, 53) AS geom" }, { expectedRevision: editRevision() });
  updateMap(ada, id, { name: "Harbour plan" }, { expectedRevision: editRevision() });
});
afterEach(async () => {
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

const ALL = { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true };
const editRevision = (of = id) => readDocumentRevision({ kind: "map", id: of })!.editRevision!;
const send = (account: string, method: string, url: string, body?: unknown) =>
  dispatchAssistantTestRoute(testAccountRequest(new Request(`http://instance.test${url}`, { method,
    headers: { "content-type": "application/json", "X-Edit-Revision": editRevision() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), undefined, account));
async function ask(account: string, method: string, url: string, body?: unknown) {
  const response = await send(account, method, url, body), text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : null };
}
const settings = async (of = id) => (await ask("ada", "GET", `/api/maps/${of}/publish/settings`)).body as unknown as PublicationSettings;
/** Ada chooses the opposite of what a map has without a choice. */
async function choose() {
  const { revision } = await settings();
  const saved = await ask("ada", "PATCH", `/api/maps/${id}/publish/settings`, { theme: "light", viewerControls: { ...ALL, tilt: false, coords: false }, settingsRevision: revision });
  expect(saved).toMatchObject({ status: 200, body: { published: false, theme: "light", viewerControls: { ...ALL, tilt: false, coords: false } } });
}

/** Every read that carries a map, beside its settings, which are refused. */
const READS = ["/api/maps", "/api/maps/{id}", "/api/maps/{id}/dependencies", "/api/maps/{id}/history", "/api/maps/{id}/layers",
  "/api/maps/{id}/preview", "/api/maps/{id}/publish", "/api/maps/{id}/published-fields", "/api/maps/{id}/search", "/api/maps/{id}/sketches"];
const PROJECT_READS = ["/api/projects", "/api/projects/P", "/api/projects/P/members"];
const address = (read: string) => read.replace("{id}", id) + (read.endsWith("/search") ? "?q=berth" : "");

it("covers every read of a map that the interface has", () => {
  const { paths } = buildOpenApiDocument() as unknown as { paths: Record<string, object> };
  const pictures = ["/api/maps/{id}/thumbnail", "/api/maps/look/{renderId}"];
  expect([...READS, "/api/maps/{id}/publish/settings", ...pictures].sort())
    .toEqual(Object.keys(paths).filter((path) => path.startsWith("/api/maps") && "get" in paths[path]).sort());
});

describe("while the map is not published", () => {
  it.each(["pat", "ed", "vi", "out", "admin"])("tells %s nothing, not even that something was chosen", async (account) => {
    const read = async () => {
      const answers: Record<string, unknown> = {};
      for (const path of [...READS, ...PROJECT_READS]) answers[path] = await ask(account, "GET", address(path));
      return answers;
    };
    const before = await read();
    await choose();
    expect(await read()).toEqual(before);
    const reached = !["out", "admin"].includes(account);
    if (reached) expect((before["/api/maps/{id}"] as { status: number }).status).toBe(200);
    for (const [method, body] of [["GET", undefined], ["PATCH", { theme: "dark", settingsRevision: (await settings()).revision }], ["PATCH", { theme: "dark", settingsRevision: "a guess" }]] as const) {
      const refused = await ask(account, method, `/api/maps/${id}/publish/settings`, body);
      expect(refused).toEqual({ status: reached ? 403 : 404, body: { error: reached
        ? { code: "forbidden", message: "Only ada can change how this map is published." }
        : { code: "not_found", message: expect.any(String) } } });
    }
    expect(await settings()).toMatchObject({ theme: "light" });
  });

  it("tells the owner by the settings and the preview alone: the map itself is as it was", async () => {
    const reads = [...READS, ...PROJECT_READS].filter((read) => !read.endsWith("/preview"));
    const read = () => Promise.all(reads.map((path) => ask("ada", "GET", address(path))));
    const shown = async (query = "") => { const { body } = await ask("ada", "GET", `/api/maps/${id}/preview${query}`); return [body!.theme, body!.viewerControls]; };
    const before = await read();
    expect(await shown()).toEqual(["dark", ALL]);
    await choose();
    expect(await read()).toEqual(before);
    expect(await shown()).toEqual(["light", { ...ALL, tilt: false, coords: false }]);
    expect(await shown("?theme=dark")).toEqual(["dark", { ...ALL, tilt: false, coords: false }]);
    expect(await shown("?viewerControls[fit]=false")).toEqual(["light", { ...ALL, fit: false }]);
  });

  it("gives an editor's save, undo, redo and new layer answers without them, and keeps them", async () => {
    await choose();
    const chosen = await settings();
    for (const [method, url, body] of [["PATCH", "", { name: "Quays" }], ["POST", "/undo"], ["POST", "/redo"], ["POST", "/undo"], ["POST", "/undo"],
      ["POST", "/layers", { name: "Cranes", sql: "SELECT 2 AS crane, ST_Point(8, 53) AS geom" }]] as const) {
      const answer = await ask("ed", method, `/api/maps/${id}${url}`, body);
      expect([url, answer.status < 300]).toEqual([url, true]);
      expect(JSON.stringify(answer.body)).not.toMatch(/viewer.?controls|published.?theme|"tilt"/i);
      const { theme, viewerControls, revision } = await settings();
      expect([theme, viewerControls, revision]).toEqual([chosen.theme, chosen.viewerControls, chosen.revision]);
    }
  });

  it("keeps them out of what the assistant is told of the map for somebody else", async () => {
    const context = { page: "builder", mapId: id, selectedLayerId: null } as const;
    const told = (account: string) => loadGrounding(context, "http://instance.test", (input, init) =>
      dispatchAssistantTestRoute(testAccountRequest(new Request(input as string, init), undefined, account)));
    const before = [await told("ed"), await told("ada")];
    await choose();
    expect([await told("ed"), await told("ada")]).toEqual(before);
  });

  it("keeps them out of a project's archive, whoever takes it", async () => {
    const archived = async (account: string) => {
      const response = await send(account, "POST", "/api/projects/P/export", { maps: [id] });
      expect(response.status).toBe(200);
      const file = path.join(directory, `${account}.zip`), out = await mkdtemp(path.join(directory, "out-"));
      await writeFile(file, Buffer.from(await response.arrayBuffer()));
      const { files } = await extractArchive(file, out, "archive.zip");
      return Promise.all(files.filter((name) => name.includes("maps/")).map((name) => readFile(path.join(out, name), "utf8")));
    };
    const before = [await archived("ed"), await archived("ada")];
    await choose();
    expect(before[0]).toHaveLength(1);
    expect([await archived("ed"), await archived("ada")]).toEqual(before);
  });
});

it.each([["ada", false], ["ada", true], ["ed", true], ["vi", false]] as const)("starts a copy made by %s with the usual choices (of a published map: %s)", async (account, published) => {
  await choose();
  if (published) expect((await ask("ada", "POST", `/api/maps/${id}/publish`, {})).status).toBe(201);
  const copy = await ask(account, "POST", `/api/maps/${id}/duplicate`);
  expect(copy.status).toBe(201);
  const its = await ask(account, "GET", `/api/maps/${String(copy.body!.id)}/publish/settings`);
  expect(its.body).toMatchObject({ published: false, theme: null, viewerControls: ALL });
});

it("shows them to everybody who reaches the map while it is published, and to the owner alone after Unpublish", async () => {
  await choose();
  expect((await ask("ada", "POST", `/api/maps/${id}/publish`, {})).status).toBe(201);
  const live = { theme: "light", viewerControls: { ...ALL, tilt: false, coords: false } };
  for (const account of ["pat", "ed", "vi"]) {
    expect((await ask(account, "GET", `/api/maps/${id}/publish`)).body).toMatchObject(live);
    expect((await ask(account, "GET", `/api/maps/${id}/publish/settings`)).status).toBe(403);
  }
  expect((await ask("ada", "DELETE", `/api/maps/${id}/publish`)).status).toBe(200);
  for (const account of ["pat", "ed", "vi"]) {
    expect(await ask(account, "GET", `/api/maps/${id}/publish`)).toEqual({ status: 204, body: null });
    expect((await ask(account, "GET", `/api/maps/${id}/preview`)).body).toMatchObject({ theme: "dark", viewerControls: ALL });
  }
  expect(await settings()).toMatchObject({ published: false, ...live });
});

it("goes with the map to a new owner, and leaves the one before", async () => {
  await choose();
  const handed = await ask("ada", "POST", `/api/maps/${id}/transfer`, { to: getAccount("ed")!.sqlName });
  expect(handed.status, JSON.stringify(handed.body)).toBeLessThan(300);
  expect((await ask("ed", "GET", `/api/maps/${id}/publish/settings`)).body).toMatchObject({ theme: "light" });
  expect((await ask("ada", "GET", `/api/maps/${id}/publish/settings`)).status).toBe(403);
});
