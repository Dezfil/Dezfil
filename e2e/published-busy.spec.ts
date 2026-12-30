import { test, expect, type Page, type Route } from "@playwright/test";
import { addLayer, createMap, patchMap, publishMap, routeHouse } from "./support";

/**
 * What a reader of a published map sees while the server has too much to do:
 * a layer it had no memory for, and a map whose turn to be drawn did not come
 * in time. The page asks again by itself, each time later, and no more often
 * than it is told, and calls a layer missing only after that. The answers that say so are put in the server's place here,
 * in its own words; every other answer is the server's.
 */

const runId = Date.now().toString(36);
/** What the server does with one question about the map. */
type Turn = "answers" | "has no memory for the layer" | "is busy";
const COME_BACK_S = 5;

/** The answer of a server that has too many maps to draw, in its own words. */
const busy = (route: Route) => route.fulfill({
  status: 503, headers: { "retry-after": String(COME_BACK_S), "cache-control": "private, no-store" }, contentType: "application/json",
  body: JSON.stringify({ error: { code: "published_maps_busy", message: "Many published maps are being opened at once.", retryAfter: COME_BACK_S } }),
});

/** Opens a published map of one layer, which a card counts. `plan` says how the server meets each
 * question about it in turn, the last of them for all that follow. */
async function open(page: Page, name: string, plan: Turn[]) {
  await page.goto("/maps");
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
  const map = await createMap(page, `${name} ${runId}`);
  const layerId = await addLayer(page, map, "Berths", "SELECT ST_Point(-10 + (i % 40), 38 + (i // 40)) AS geometry FROM range(0, 400) AS r(i)");
  await patchMap(page, map, { widgetsPublished: true, widgets: [{ id: "count", type: "formula", layerId, title: "Berths in all", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }] });
  const token = await publishMap(page, map), asked: number[] = [];
  await page.route((url) => url.pathname === `/api/published/${token}`, async (route: Route) => {
    const turn = plan[Math.min(asked.length, plan.length - 1)];
    asked.push(Date.now());
    if (turn === "is busy") return busy(route);
    const response = await route.fetch(), view = await response.json();
    expect(view.layers).toHaveLength(1);
    expect(view.layers[0].render.ok).toBe(true);
    if (turn === "answers") return route.fulfill({ response, json: view });
    view.layers[0].render = { layerId: view.layers[0].id, ok: false, error: { code: "query_memory_exceeded", message: "The query exceeded the configured engine memory budget for user SQL." } };
    return route.fulfill({ response, json: view });
  });
  await page.goto(`/v/${token}`);
  return { asked, waits: () => asked.slice(1).map((at, i) => (at - asked[i]) / 1000) };
}
const refused = (page: Page) => page.locator("[data-layer-failed]");
const onItsWay = (page: Page) => page.getByText("Loading layers…", { exact: true });
const loading = (page: Page) => page.getByText("Loading map…");
/** The map alone, basemap and layers, without all that lies on it. */
const picture = (page: Page) => page.screenshot({ style: "body * { visibility: hidden !important; } canvas { visibility: visible !important; }" });
/** The layer is drawn: the map is another than without it. */
async function expectDrawn(page: Page, without: Buffer) {
  try { await expect.poll(async () => (await picture(page)).equals(without), { timeout: 30_000 }).toBe(false); }
  finally {
    await test.info().attach("without the layer", { body: without, contentType: "image/png" });
    await test.info().attach("with it", { body: await page.screenshot(), contentType: "image/png" });
  }
}

test.beforeEach(async ({ context }) => { await routeHouse(context, { basemapStyleStub: true }); });

test("a layer that the server had no memory for comes by itself, without a reload", async ({ page }) => {
  const map = await open(page, "Pressed", ["has no memory for the layer", "answers"]);
  await expect(onItsWay(page)).toBeVisible();
  await expect(refused(page)).toHaveCount(0);
  const without = await picture(page);
  await page.evaluate(() => { document.documentElement.dataset.same = "yes"; });

  await expect(onItsWay(page)).toHaveCount(0, { timeout: 15_000 });
  await expect(refused(page)).toHaveCount(0);
  await expectDrawn(page, without);
  expect(map.waits()[0]).toBeGreaterThanOrEqual(3.9);
  // The map is whole: nobody asks any more.
  await page.waitForTimeout(12_000);
  expect(map.asked).toHaveLength(2);
  expect(await page.evaluate(() => document.documentElement.dataset.same)).toBe("yes");
});

test("a layer that is refused each time is asked for three times more, and then by its reader", async ({ page }) => {
  const map = await open(page, "Too large", ["has no memory for the layer"]);
  await expect(onItsWay(page)).toBeVisible();
  await expect(refused(page)).toHaveCount(0);
  await expect.poll(() => map.asked.length, { timeout: 60_000 }).toBe(4);
  const [first, second, third] = map.waits();
  expect(first).toBeGreaterThanOrEqual(3.9);
  expect(second).toBeGreaterThanOrEqual(7.9);
  expect(third).toBeGreaterThanOrEqual(15.9);
  // Another try would come 32 to 42 seconds after the last.
  await page.waitForTimeout(44_000);
  expect(map.asked).toHaveLength(4);
  await expect(refused(page)).toContainText("Berths didn’t load");
  await expect(refused(page)).toContainText("Something went wrong on the server. Try again in a moment.");
  await expect(onItsWay(page)).toHaveCount(0);
  const answered = page.waitForResponse((response) => response.url().includes("/api/published/"));
  await page.locator("[data-layer-retry]").click();
  await answered;
  expect(map.asked).toHaveLength(5);
  await expect(refused(page)).toContainText("Berths didn’t load");
});

test("a map whose turn did not come in time goes on loading, and opens when the server has the time", async ({ page }) => {
  let counts = 0;
  await page.route("**/api/published/*/widget-values", (route) => (++counts === 1 ? busy(route) : route.continue()));
  const map = await open(page, "In line", ["is busy", "is busy", "answers"]);
  await expect.poll(() => map.asked.length, { timeout: 30_000 }).toBe(2);
  await expect(loading(page)).toBeVisible();
  await expect(refused(page)).toHaveCount(0);

  await expect(loading(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("canvas.maplibregl-canvas")).toBeVisible();
  await expect(refused(page)).toHaveCount(0);
  // Its numbers were told to wait as well.
  await expect(page.getByText("Berths in all")).toBeVisible();
  await expect(page.getByText("400", { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(counts).toBe(2);
  expect(map.asked).toHaveLength(3);
  for (const wait of map.waits()) expect(wait).toBeGreaterThanOrEqual(COME_BACK_S - 0.1);
});

test("a map that is open stays on the screen while the server is busy, and its missing layer comes after", async ({ page }) => {
  const map = await open(page, "Both", ["has no memory for the layer", "is busy", "answers"]);
  await expect(onItsWay(page)).toBeVisible();
  const without = await picture(page);
  await expect.poll(() => map.asked.length, { timeout: 15_000 }).toBe(2);
  await page.waitForTimeout(2_000);
  await expect(loading(page)).toHaveCount(0);
  await expect(onItsWay(page)).toBeVisible();
  await expect(onItsWay(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(refused(page)).toHaveCount(0);
  await expectDrawn(page, without);
  expect(map.asked).toHaveLength(3);
});
