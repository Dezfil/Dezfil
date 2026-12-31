// A map that waits for a reload, in a real browser: what a person was in the
// middle of when somebody else's version overtook them stays on the page and
// is named among what they would lose, and nothing of it reaches the server.
// The timeline still moves, in this page alone.
//
// Run against a fresh scratch instance.
import { test, expect, type Page } from "@playwright/test";
import { readThenWriteRequestSetup } from "./edit-basis";
import { closeAll, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";
import { routeHouse } from "./support";

const WAITS = "Reload the map to change it. Bo saved a newer version of this map.";
const POINTS = `SELECT ST_Point(13 + i * 0.1, 52 + i * 0.05) AS geometry, TIMESTAMP '2026-01-01' + to_days(i::INTEGER) AS at, i AS speed FROM range(0, 11) t(i)`;

const CLASSED = {
  fill: { type: "quantile", attribute: "speed", palette: "global_warming", breaks: [5], colors: [{ r: 26, g: 93, b: 74, a: 0.9 }, { r: 233, g: 179, b: 91, a: 0.9 }] },
  fillOpacity: 1, stroke: { r: 12, g: 16, b: 24, a: 1 }, strokeOpacity: 1, strokeWidth: 0, pointRadius: 5, opacity: 1,
};

interface Shared { page: Page; path: string; layer: string; project: string; ada: Person; bo: Person; overtaken: () => Promise<void>; writes: string[]; stored: () => Promise<{ timeline: unknown; layers: { id: string }[] }> }

/** Ada's map with a layer, open in her browser, and Bo who may edit it. */
async function shared(browser: Parameters<typeof invitePerson>[0], request: Parameters<typeof invitePerson>[1], baseURL: string, people: Person[], layer: object, map: object = {}): Promise<Shared> {
  const tag = runTag();
  const ada = await invitePerson(browser, request, baseURL, "Ada", tag); people.push(ada);
  const bo = await invitePerson(browser, request, baseURL, "Bo", tag); people.push(bo);
  const made = await ada.api.post("/api/maps", { data: { name: `Harbour ${tag}` } }); expect(made.status()).toBe(201);
  const { id } = await made.json(), path = `/api/maps/${id}`;
  const add = async (name: string) => {
    const created = await readThenWriteRequestSetup(ada.api, path, () => ({ method: "POST", path: `${path}/layers`, options: { data: { name, sql: POINTS } } }));
    expect(created.status()).toBe(201);
    return (await created.json()).id as string;
  };
  const layerId = await add("Berths");
  await add("Quays");
  expect((await readThenWriteRequestSetup(ada.api, path, () => ({ method: "PATCH", path: `/api/layers/${layerId}`, options: { data: layer } }))).status()).toBe(200);
  if (Object.keys(map).length) expect((await readThenWriteRequestSetup(ada.api, path, () => ({ method: "PATCH", options: { data: { ...map, ...("timeline" in map ? { timeline: { ...(map.timeline as object), layerId } } : {}) } } }))).status()).toBe(200);
  const project = await createProject(ada, `Project ${tag}`, { addMaps: [id] });
  await share(ada, project, bo, "editor");
  await routeHouse(ada.context, { basemapStyleStub: true });
  const page = await ada.context.newPage();
  await page.goto(`/maps/${id}`);
  await expect(page.locator("li", { hasText: "Berths" }).getByRole("button", { name: "Layer menu", exact: true })).toBeVisible({ timeout: 60_000 });
  const writes: string[] = [];
  page.on("request", (one) => { if (["POST", "PATCH", "PUT", "DELETE"].includes(one.method()) && !/widget-values|\/render|thumbnail|viewport/.test(one.url())) writes.push(`${one.method()} ${new URL(one.url()).pathname}`); });
  return { page, path, layer: layerId, project, ada, bo, writes, stored: async () => (await ada.api.get(path)).json(),
    // Bo saves first, and Ada's next change is refused: she hides the other
    // layer, which leaves the focus and an open drawing where they are.
    overtaken: async () => {
      expect((await readThenWriteRequestSetup(bo.api, path, () => ({ method: "PATCH", options: { data: { name: "Theirs" } } }))).status()).toBe(200);
      await page.locator("li", { hasText: "Quays" }).getByRole("button", { name: /^Hide layer/ }).evaluate((eye: HTMLElement) => eye.click());
      await expect(page.locator("[data-stale-recovery]")).toContainText("Bo saved a newer version of this map");
      writes.length = 0;
    } };
}
const losses = async (page: Page) => {
  await page.locator("[data-stale-recovery]").getByRole("button", { name: "Reload…", exact: true }).click();
  return page.locator("[data-stale-recovery] [data-state-list] li");
};

test("a shape begun before the map waits stays, is named, and nothing of it is sent", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const { page, overtaken, writes, ada, path } = await shared(browser, request, baseURL!, people, { visible: true });
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    const bar = page.locator("[data-draw-bar]"), overlay = page.locator("svg[data-drawing]");
    await bar.getByRole("button", { name: "Draw a polygon" }).click();
    for (const [x, y] of [[700, 300], [900, 300], [900, 450]]) await page.mouse.click(x, y);
    await expect(overlay.locator("circle")).toHaveCount(3);
    await overtaken();
    await expect(bar).toContainText(WAITS);
    await expect(bar.getByRole("button", { name: `Draw a polygon: ${WAITS}` })).toBeDisabled();
    for (const key of ["Enter", "Backspace", "Escape", "ControlOrMeta+z"]) await page.keyboard.press(key);
    await page.mouse.click(760, 420);
    await expect(overlay.locator("circle")).toHaveCount(3);
    await test.info().attach("drawing-waits", { body: await page.screenshot(), contentType: "image/png" });
    await bar.getByRole("button", { name: "Done", exact: true }).click();
    await expect(bar).toHaveCount(0);
    await expect(overlay.locator("circle")).toHaveCount(3);
    await expect(await losses(page)).toHaveText([/^QuaysHidden on the map\./, /^DrawingAn unfinished polygon\./]);
    // Escape answers the question, and not the drawing behind it.
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-stale-recovery=asked]")).toHaveCount(0);
    await expect(overlay.locator("circle")).toHaveCount(3);
    expect(writes).toEqual([]);
    expect(await (await ada.api.get(`${path}/sketches`)).json()).toEqual([]);
    await losses(page);
    await page.getByRole("button", { name: "Drop my changes and reload" }).click();
    await expect(page.locator("[data-stale-recovery]")).toHaveCount(0);
    await expect(overlay).toHaveCount(0);
  } finally { await closeAll(people); }
});

test("a legend label being typed on the map is taken in, and the timeline moves in this page alone", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const { page, overtaken, writes, stored, layer } = await shared(browser, request, baseURL!, people,
      { filters: [{ kind: "timerange", field: "at", min: null, max: null }], style: CLASSED },
      { timeline: { field: "at" } });
    const strip = page.getByTestId("timeline");
    await expect(strip).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: /^Edit label/ }).first().click();
    const label = page.getByRole("textbox", { name: /^Legend label/ });
    await label.fill("Slow ships");
    await overtaken();
    const before = await stored();
    await expect(label).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Edit label/ })).toHaveCount(0);
    await expect(page.locator("[data-drag-canvas]")).toContainText("Slow ships");
    const readout = page.getByTestId("timeline-window"), whole = await readout.textContent();
    await expect(strip.getByRole("button", { name: "Hide timeline" })).toHaveCount(0);
    const start = strip.getByRole("slider", { name: "Window start" });
    await start.focus();
    for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowRight");
    await start.blur();
    await strip.getByRole("button", { name: "Playback speed" }).click();
    await expect(strip.getByRole("button", { name: "Playback speed" })).toHaveText("2×");
    await page.waitForTimeout(800);
    await expect(readout).not.toHaveText(whole!);
    await test.info().attach("timeline-waits", { body: await page.screenshot(), contentType: "image/png" });
    // The view is one for everybody, so it is not sent either.
    await page.mouse.move(900, 500); await page.mouse.down(); await page.mouse.move(1000, 560, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(1500);
    const rows = await losses(page);
    await expect(rows).toHaveText([/^Berths: legend labelsSlow ships/, /^QuaysHidden on the map\./]);
    expect(writes).toEqual([]);
    const after = await stored();
    expect([after.timeline, after.layers.find(({ id }) => id === layer)]).toEqual([before.timeline, before.layers.find(({ id }) => id === layer)]);
  } finally { await closeAll(people); }
});

test("somebody who is made a Viewer draws no more once the map has said so", async ({ browser, request, baseURL }) => {
  const people: Person[] = [];
  try {
    const { path, project, ada, bo } = await shared(browser, request, baseURL!, people, { visible: true });
    await routeHouse(bo.context, { basemapStyleStub: true });
    const page = await bo.context.newPage();
    await page.goto(new URL(path.replace("/api", ""), baseURL!).href);
    await page.getByRole("button", { name: "Draw", exact: true }).click({ timeout: 60_000 });
    const bar = page.locator("[data-draw-bar]");
    await bar.getByRole("button", { name: "Draw points" }).click();
    await page.mouse.click(760, 420);
    // The answer lists the asking person's own drawings alone.
    const drawn = async () => ((await (await bo.api.get(`${path}/sketches`)).json()) as { rowCount: number }[]).map(({ rowCount }) => rowCount);
    await expect.poll(drawn).toEqual([1]);
    await expect(page.locator("svg[data-armed]")).toHaveCount(1);
    await share(ada, project, bo, "viewer");
    await page.locator("li", { hasText: "Quays" }).getByRole("button", { name: /^Hide layer/ }).evaluate((eye: HTMLElement) => eye.click());
    await expect(page.locator("[data-stale-recovery]")).toContainText("You can no longer edit this map");
    await expect(page.locator("svg[data-armed]")).toHaveCount(0);
    await expect(bar).toContainText("You can no longer edit this map.");
    await expect(bar.getByRole("button", { name: "Draw points: You can no longer edit this map." })).toBeDisabled();
    for (const [x, y] of [[800, 440], [840, 460]]) await page.mouse.click(x, y);
    await test.info().attach("viewer-draws-no-more", { body: await page.screenshot(), contentType: "image/png" });
    await page.waitForTimeout(1000);
    expect(await drawn()).toEqual([1]);
  } finally { await closeAll(people); }
});
