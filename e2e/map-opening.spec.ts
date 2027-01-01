import { test, expect, type Page } from "@playwright/test";
import { addLayer, createMap, patchMap, routeHouse } from "./support";
import { expectPaintedCamera, paintedCamera, startCameraBasemap } from "./camera-bounds-support";
import { readThenWriteRequestSetup } from "./edit-basis";
import { closeAll, createMapWithLayer, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";

/**
 * A map opens at its saved view, which is what its card picture shows. One
 * made through the API and never framed still has the starting view, no
 * view of its own: its first opening frames its data, and that framing is
 * saved as its view.
 */
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
let ground: Awaited<ReturnType<typeof startCameraBasemap>>;
test.beforeAll(async () => { ground = await startCameraBasemap(); });
test.afterAll(async () => { await ground.close(); });

/** Two points about 15 km apart near Lagos, far from the starting view. */
const MARKS = [[3.35, 6.45], [3.45, 6.55]] as const;

async function mapWithMarks(page: Page, name: string) {
  const id = await createMap(page, name);
  for (const [i, [lng, lat]] of MARKS.entries()) await addLayer(page, id, `Mark ${i}`, `SELECT ST_Point(${lng}, ${lat}) AS geom`);
  await patchMap(page, id, { customBasemap: { url: ground.url, name: "Opening ground", force: true } });
  return id;
}
/** A query's result, added to a map that is there already. */
async function addResultTo(page: Page, name: string) {
  await page.goto("/sql");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("SELECT ST_Point(3.4, 6.5) AS geom");
  await page.getByRole("button", { name: "Run query" }).click();
  await page.getByRole("button", { name: "Add as map layer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: new RegExp(name) }).click();
  await page.waitForURL("**/maps/*?layer=*");
}
const savedView = async (page: Page, id: string) => (await (await page.request.get(`/api/maps/${id}`)).json()).viewport;

test("a map with no view of its own opens framed to its data and keeps that view", async ({ page, context, baseURL }) => {
  if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance on a separate port.");
  await routeHouse(context);
  await page.goto("/maps");
  const id = await mapWithMarks(page, "Opening without a view");
  try {
    const start = await savedView(page, id);
    await page.goto(`/maps/${id}`);
    const host = page.locator("[data-map-camera]");
    await expect.poll(async () => (await paintedCamera(host)).zoom, { timeout: 20000 }).toBeGreaterThan(start.zoom + 5);
    // The camera the framing settles on, and the view saved from it.
    await expect.poll(async () => {
      const [live, saved] = [await paintedCamera(host), await savedView(page, id)];
      return Math.max(Math.abs(saved.lng - live.lng), Math.abs(saved.lat - live.lat), Math.abs(saved.zoom - live.zoom));
    }, { message: "the framing is saved as the map's view", timeout: 20000 }).toBeLessThan(1e-6);
    const framed = await paintedCamera(host);
    expect(Math.abs(framed.lng - 3.4)).toBeLessThan(0.05);
    expect(Math.abs(framed.lat - 6.5)).toBeLessThan(0.05);
    expect(framed.zoom).toBeGreaterThan(start.zoom + 5);
  } finally { await readThenWriteRequestSetup(page.request, `/api/maps/${id}`, () => ({ method: "DELETE" })); }
});

test("a map with a view of its own opens there, on every visit", async ({ page, context, baseURL }) => {
  if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance on a separate port.");
  await routeHouse(context);
  await page.goto("/maps");
  const id = await mapWithMarks(page, "Opening at its view");
  try {
    // A wide view over the Gulf of Guinea: the marks are in it, but the
    // map is not framed to them.
    const camera = { lng: 2, lat: 4, zoom: 5, pitch: 0, bearing: 0 };
    await patchMap(page, id, { viewport: camera });
    for (const visit of [1, 2]) {
      await page.goto(`/maps/${id}`);
      await expect(page.getByText("1 feature", { exact: true }).first(), `visit ${visit}`).toBeVisible();
      await expectPaintedCamera(page.locator("[data-map-camera]"), camera);
    }
    expect(await savedView(page, id)).toEqual(camera);
  } finally { await readThenWriteRequestSetup(page.request, `/api/maps/${id}`, () => ({ method: "DELETE" })); }
});

test("a map that a layer was added to opens framed until that view is saved, and then where it was left", async ({ page, context, baseURL }) => {
  if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance on a separate port.");
  await routeHouse(context);
  await page.goto("/maps");
  const name = `Opening with a new layer ${runTag()}`, id = await mapWithMarks(page, name);
  const host = page.locator("[data-map-camera]");
  const zoom = async () => (await paintedCamera(host)).zoom;
  const settled = async () => { await expect.poll(async () => Math.abs((await savedView(page, id)).zoom - (await zoom())), { timeout: 20_000 }).toBeLessThan(1e-6); };
  const set = { lng: 2, lat: 4, zoom: 5, pitch: 0, bearing: 0 };
  try {
    await patchMap(page, id, { viewport: set });
    // No view is saved at first, as for somebody who loads the page anew at once.
    const saves = (url: URL) => url.pathname === `/api/maps/${id}`;
    await page.route(saves, (route) => route.request().method() === "PATCH" && "viewport" in route.request().postDataJSON()
      ? route.fulfill({ status: 503, json: { code: "busy", message: "Later." } }) : route.fallback());
    await addResultTo(page, name);
    await expect.poll(zoom, { message: "framed for the layer", timeout: 20_000 }).toBeGreaterThan(10);
    await page.reload();
    await expect.poll(zoom, { message: "framed again, as nothing is saved", timeout: 20_000 }).toBeGreaterThan(10);
    expect(await savedView(page, id)).toEqual(set);
    await page.unroute(saves);
    await expect.poll(async () => (await savedView(page, id)).zoom, { message: "and saved", timeout: 20_000 }).toBeGreaterThan(10);
    await settled();
    const framed = await savedView(page, id);
    await page.getByRole("button", { name: "Zoom out" }).click();
    await expect.poll(async () => (await savedView(page, id)).zoom, { message: "the view that was set is saved", timeout: 20_000 }).toBeLessThan(framed.zoom - 0.9);
    await settled();
    const left = await savedView(page, id);
    await page.reload();
    await expect(page.getByText("1 feature", { exact: true }).first()).toBeVisible();
    await expectPaintedCamera(host, { pitch: 0, bearing: 0, ...left });
    expect(await savedView(page, id)).toEqual(left);
    // Loaded anew once more before the view was set, and then, in the page that
    // stands, for what somebody else saved.
    await patchMap(page, id, { viewport: set });
    await page.reload();
    await expect.poll(zoom, { message: "framed while the map has the view it had", timeout: 20_000 }).toBeGreaterThan(10);
    await expect.poll(async () => (await savedView(page, id)).zoom, { timeout: 20_000 }).toBeGreaterThan(10);
    await page.getByRole("button", { name: "Zoom out" }).click();
    await expect.poll(async () => (await savedView(page, id)).zoom, { timeout: 20_000 }).toBeLessThan(framed.zoom - 0.9);
    await settled();
    const again = await savedView(page, id);
    const renamed = await readThenWriteRequestSetup(page.request, `/api/maps/${id}`, () => ({ method: "PATCH", options: { data: { name: `${name}, by somebody else` } } }));
    expect(renamed.status()).toBe(200);
    await page.getByRole("button", { name: "Hide layer" }).first().click();
    const notice = page.locator("[data-stale-recovery]");
    await notice.getByRole("button", { name: /^Reload/ }).click();
    await notice.getByRole("button", { name: "Drop my changes and reload" }).click();
    await expect(notice).toHaveCount(0);
    await page.waitForTimeout(2000);
    await expectPaintedCamera(host, { pitch: 0, bearing: 0, ...again });
    expect(await savedView(page, id)).toEqual(again);
  } finally { await readThenWriteRequestSetup(page.request, `/api/maps/${id}`, () => ({ method: "DELETE" })); }
});

test("a phone, which saves no view, opens a map framed for its new layer each time", async ({ browser, page, baseURL }) => {
  if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance on a separate port.");
  await page.goto("/maps");
  const name = `Opening on a phone ${runTag()}`, id = await mapWithMarks(page, name);
  const set = { lng: 2, lat: 4, zoom: 5, pitch: 0, bearing: 0 };
  await patchMap(page, id, { viewport: set });
  const context = await browser.newContext({ baseURL, storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await routeHouse(context);
    const phone = await context.newPage(), host = phone.locator("[data-map-camera]");
    const framed = async (when: string) => { await expect.poll(async () => (await paintedCamera(host)).zoom, { message: when, timeout: 20_000 }).toBeGreaterThan(9); };
    await addResultTo(phone, name);
    await framed("at the arrival");
    await phone.reload();
    await framed("loaded anew");
    const address = phone.url();
    await phone.goto("/maps");
    await phone.goBack();
    await expect(phone).toHaveURL(address);
    await framed("after Back");
    expect(await savedView(page, id)).toEqual(set);
  } finally {
    await context.close();
    await readThenWriteRequestSetup(page.request, `/api/maps/${id}`, () => ({ method: "DELETE" }));
  }
});

test("the address of a map with a new layer opens it at its saved view for whoever it is sent to", async ({ page, context, baseURL }) => {
  if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance on a separate port.");
  await routeHouse(context);
  await page.goto("/maps");
  const id = await mapWithMarks(page, "Opening under a sent address");
  const camera = { lng: 2, lat: 4, zoom: 5, pitch: 0, bearing: 0 };
  try {
    await patchMap(page, id, { viewport: camera });
    const { layers } = await (await page.request.get(`/api/maps/${id}`)).json() as { layers: { id: string }[] };
    await page.goto(`/maps/${id}?layer=${layers[0].id}`);
    await expect(page.getByText("1 feature", { exact: true }).first()).toBeVisible();
    await expectPaintedCamera(page.locator("[data-map-camera]"), camera);
    await page.waitForTimeout(1500);
    expect(await savedView(page, id)).toEqual(camera);
  } finally { await readThenWriteRequestSetup(page.request, `/api/maps/${id}`, () => ({ method: "DELETE" })); }
});

test("a reader's maps open framed to their data, one after another in one tab", async ({ browser, request, baseURL }) => {
  if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance on a separate port.");
  const people: Person[] = [];
  try {
    const tag = runTag();
    const owner = await invitePerson(browser, request, baseURL, "Framer", tag);
    const reader = await invitePerson(browser, request, baseURL, "Reader", tag);
    people.push(owner, reader);
    const marks = MARKS.map(([lng, lat], i) => ({ name: `Mark ${i}`, sql: `SELECT ST_Point(${lng}, ${lat}) AS geom` }));
    const names = ["First", "Second", "Third"].map((name) => `${name} survey ${tag}`);
    const maps: string[] = [];
    for (const name of names) maps.push((await createMapWithLayer(owner, name, marks)).id);
    await share(owner, await createProject(owner, `Surveys ${tag}`, { addMaps: maps }), reader, "viewer");
    await routeHouse(reader.context);
    const page = await reader.context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/maps");
    // From the second map on the canvas's code is there already: it stands
    // before the page has read where the reader's stage begins.
    for (const [i, name] of names.entries()) {
      await page.getByRole("link", { name: `Open ${name}`, exact: true }).click();
      await page.waitForURL(`**/maps/${maps[i]}`);
      const host = page.locator("[data-map-camera]");
      await expect.poll(async () => (await paintedCamera(host)).zoom, { message: `${name} is framed`, timeout: 20_000 }).toBeGreaterThan(10);
      const camera = await paintedCamera(host);
      expect(Math.abs(camera.lng - 3.4), name).toBeLessThan(0.05);
      expect(Math.abs(camera.lat - 6.5), name).toBeLessThan(0.05);
      await page.getByRole("navigation", { name: "Product navigation" }).getByRole("link", { name: "Maps", exact: true }).click();
      await page.waitForURL("**/maps");
    }
  } finally { await closeAll(people); }
});

test("a map whose tiles are still being made is framed once they are there, and stays where it was moved meanwhile", async ({ browser, request, baseURL }) => {
  if (!baseURL || new URL(baseURL).port === "3000") throw new Error("Use an isolated instance on a separate port.");
  const people: Person[] = [];
  try {
    const tag = runTag();
    const owner = await invitePerson(browser, request, baseURL, "Maker", tag);
    const reader = await invitePerson(browser, request, baseURL, "Looker", tag);
    people.push(owner, reader);
    const marks = MARKS.map(([lng, lat], i) => ({ name: `Mark ${i}`, sql: `SELECT ST_Point(${lng}, ${lat}) AS geom` }));
    const { id } = await createMapWithLayer(owner, `Tiles to come ${tag}`, marks);
    await share(owner, await createProject(owner, `Tiles ${tag}`, { addMaps: [id] }), reader, "viewer");
    // The reader first: what the builder frames is saved as the map's view.
    for (const [who, person, moves] of [["a reader who moves it", reader, true], ["a reader", reader, false], ["its author", owner, false]] as const) {
      await routeHouse(person.context);
      const page = await person.context.newPage();
      await page.setViewportSize({ width: 1440, height: 900 });
      let made = false;
      await page.route(/\/api\/layers\/[^/]+\/render$/, (route) => made ? route.continue() : route.fulfill({ json: {
        layerId: new URL(route.request().url()).pathname.split("/")[3], ok: true, mode: "tiled", geojson: null, tiles: { state: "building" } } }));
      await page.goto(`/maps/${id}`);
      const host = page.locator("[data-map-camera]");
      await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(3000);
      const opened = await paintedCamera(host);
      expect(opened.zoom, `${who}: nothing says yet where the data lies`).toBeLessThan(4);
      if (moves) {
        await page.getByRole("button", { name: "Zoom in" }).click();
        await expect.poll(async () => (await paintedCamera(host)).zoom).toBeCloseTo(opened.zoom + 1, 3);
      }
      made = true;
      if (moves) {
        await page.waitForTimeout(5000);
        expect((await paintedCamera(host)).zoom, who).toBeCloseTo(opened.zoom + 1, 3);
      } else {
        await expect.poll(async () => (await paintedCamera(host)).zoom, { message: `${who}: framed`, timeout: 20_000 }).toBeGreaterThan(10);
        await page.waitForTimeout(1200);
        const camera = await paintedCamera(host);
        expect([Math.abs(camera.lng - 3.4) < 0.05, Math.abs(camera.lat - 6.5) < 0.05], who).toEqual([true, true]);
      }
      await page.close();
    }
  } finally { await closeAll(people); }
});
