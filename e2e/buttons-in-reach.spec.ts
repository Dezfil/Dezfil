// What a finger has to reach and an eye has to see where a screen is small,
// measured where it is laid out: nothing of it shows in a unit test.
//
// Run against a fresh scratch instance.
import { test, expect, type Locator, type Page } from "@playwright/test";
import { closePages, DESK, person } from "./phone-page-support";
import { onScreen, phone, type Frame } from "./small-screen-support";
import { addLayer, createMap, patchLayer, patchMap, publishMap, seedCsv } from "./support";
import { closeAll, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";

const UPRIGHT: Frame = { width: 390, height: 844 };
const NARROW: Frame = { width: 360, height: 640 };
const TABLET: Frame = { width: 1024, height: 768 };
const tag = Date.now().toString(36);

/** A place in each corner of a square, and one in its middle. */
const SQUARE: [number, number][] = [[13.3, 52.582], [13.5, 52.582], [13.4, 52.521], [13.3, 52.46], [13.5, 52.46]];
/** Three along a road from north to south. */
const ROAD: [number, number][] = [[13.38, 52.7], [13.42, 52.5], [13.38, 52.3]];
const ID = "97bfa3db-3579-46ea-82f5-e4c1d0aa7be2";
const NOTE = "Counted by hand on both sides of the road, in the rain, and again a week later by somebody else, because the first count could not be right.";
const at: Record<"square" | "road" | "legend" | "full" | "timed" | "detail", { mapId: string; token: string }> = {} as never;

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const page = await person(browser, baseURL!, { width: 1280, height: 800 }, DESK);
  await page.goto("/maps");
  const csv = (places: [number, number][]) => `name,ref,note,lon,lat\n${places.map(([lon, lat], i) => `Tree ${i},${ID},"${NOTE}",${lon},${lat}`).join("\n")}\n`;
  await seedCsv(page, `trees_${tag}`, csv(SQUARE));
  await seedCsv(page, `road_${tag}`, csv(ROAD));
  // Made through the API and opened by nobody yet, so each has the starting
  // view and opens on its data.
  const made = async (name: string, table: string, layer: Record<string, unknown>, map: (layerId: string) => Record<string, unknown> = () => ({})) => {
    const mapId = await createMap(page, name);
    const layerId = await addLayer(page, mapId, "Trees", `SELECT * FROM ${table}_${tag}`);
    await patchLayer(page, layerId, layer);
    if (Object.keys(map(layerId)).length > 0) await patchMap(page, mapId, map(layerId));
    return { mapId, token: await publishMap(page, mapId) };
  };
  at.square = await made("Five trees", "trees", { inLegend: false });
  at.road = await made("Three trees along a road", "road", { inLegend: false });
  at.legend = await made("Five trees and their legend", "trees", { inLegend: true }, () => ({ legendCorner: "bottom-left" }));
  const count = (layerId: string) => (title: string) => ({ id: title, type: "formula", layerId, title, field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true });
  at.full = await made("Five trees, their legend and four cards", "trees", { inLegend: true }, (layerId) => ({ legendCorner: "bottom-left", widgets: ["One", "Two", "Three", "Four"].map(count(layerId)) }));
  await seedCsv(page, `timed_${tag}`, `name,ts,lon,lat\n${ROAD.map(([lon, lat], i) => `Tree ${i},${new Date(Date.UTC(2025, 0, 1 + i)).toISOString()},${lon},${lat}`).join("\n")}\n`);
  at.timed = await made("Three trees in three days", "timed", { inLegend: true, filters: [{ kind: "timerange", field: "ts", min: null, max: null }] }, (layerId) => ({ legendCorner: "bottom-left", timeline: { layerId, field: "ts", speed: 1 } }));
  at.detail = await made("Trees with long notes", "trees", { inLegend: false, popup: ["name", "ref", "note"] });
  await closePages();
});
test.afterEach(closePages);

/** The boxes of what stands over the map, by what they are. */
const over = (page: Page, parts: Record<string, string>) => page.evaluate((parts) => Object.entries(parts).flatMap(([name, selector]) =>
  [...document.querySelectorAll<HTMLElement>(selector)].map((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect();
    return { name: `${name} ${el.getAttribute("aria-label") ?? ""}`.trim(), left, top, right, bottom };
  }).filter((box) => box.right > box.left && box.bottom > box.top)), parts);

/** The map once it has come to rest. */
async function still(page: Page): Promise<void> {
  const camera = () => page.locator("[data-map-camera]").getAttribute("data-map-camera");
  await expect(page.locator("[data-map-camera]")).toBeAttached({ timeout: 60_000 });
  await expect.poll(async () => { const before = await camera(); await page.waitForTimeout(300); return before === (await camera()); }).toBe(true);
}
/** The places that lie under something, or off the screen. A dot is 6 pixels
 * round its place. */
async function hidden(page: Page, places: [number, number][], frame: Frame, parts: Record<string, string>): Promise<string[]> {
  const boxes = await over(page, parts), out: string[] = [];
  expect(boxes.length).toBeGreaterThan(2);
  for (const [i, { x, y }] of (await onScreen(page, places, frame)).entries()) {
    for (const box of boxes) if (x > box.left - 6 && x < box.right + 6 && y > box.top - 6 && y < box.bottom + 6) out.push(`place ${i} under ${box.name}`);
    if (x < 6 || y < 6 || x > frame.width - 6 || y > frame.height - 6) out.push(`place ${i} off the screen`);
  }
  return out;
}

test.describe("in Share", () => {
  const people: Person[] = [];
  test.afterAll(() => closeAll(people));

  test("the cross that takes a person out shows without a mouse, a finger wide", async ({ browser, request, baseURL }) => {
    const run = runTag();
    const mara = await invitePerson(browser, request, baseURL!, "Mara", run);
    people.push(mara);
    const page = await person(browser, baseURL!, UPRIGHT);
    await page.goto("/projects");
    const me = { api: page.request } as Person;
    const project = await createProject(me, `Tram corridors ${run}`);
    await share(me, project, mara, "editor");
    for (const frame of [UPRIGHT, { width: 360, height: 740 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(frame);
      await page.goto(`/projects/${project}`);
      await page.getByRole("button", { name: "Share", exact: true }).tap();
      const cross = page.getByRole("button", { name: `Remove ${mara.name}` });
      await expect(cross).toBeVisible();
      await expect(cross, `at ${frame.width}`).toHaveCSS("opacity", "1");
      expect(await answersAt(cross, 21), `at ${frame.width}`).toBe(true);
      const sheet = (await page.getByRole("dialog", { name: /^Share / }).boundingBox())!, box = (await cross.boundingBox())!;
      expect(box.x + box.width, `at ${frame.width}`).toBeLessThanOrEqual(sheet.x + sheet.width);
      const role = page.getByRole("button", { name: `${mara.name}, Editor` });
      await expect(role).toBeVisible();
      // The name is whole, or it is cut where the role begins and not before.
      const name = page.locator("[data-member]").filter({ has: cross }).getByText(mara.name, { exact: true }), from = (await name.boundingBox())!;
      const whole = await name.evaluate((el) => el.scrollWidth <= el.clientWidth);
      expect(whole || (await role.boundingBox())!.x - from.x - from.width < 16, `the name at ${frame.width}`).toBe(true);
      const sqlName = (await page.locator("[data-member]").filter({ has: cross }).locator("small > *").first().boundingBox())!;
      expect(sqlName.x + sqlName.width, `the name in SQL at ${frame.width}`).toBeLessThanOrEqual((await role.boundingBox())!.x);
      await page.keyboard.press("Escape");
    }
  });
});

/** Whether a control answers a finger this far from its middle, each way. */
const answersAt = (control: Locator, far: number) => control.evaluate((el, far) => {
  const { left, top, width, height } = el.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
  return [[0, 0], [far, 0], [-far, 0], [0, far], [0, -far]].every(([dx, dy]) => {
    const met = document.elementFromPoint(x + dx, y + dy);
    return met !== null && el.contains(met);
  });
}, far);

test("on a tablet what a row does shows without a mouse", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, TABLET);
  await page.goto("/sql");
  const row = page.locator(`[data-name="trees_${tag}"]`);
  await expect(row).toBeVisible({ timeout: 60_000 });
  for (const name of ["Open as SQL", "Insert at the cursor"]) await expect(row.getByRole("button", { name })).toBeVisible();
  // The number of its rows stays beside them.
  await expect(row.getByText("5", { exact: true })).toBeVisible();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText("SELECT 1 AS one");
  await page.getByRole("button", { name: "Run query" }).tap();
  await page.getByRole("tab", { name: /^History/ }).tap();
  await page.touchscreen.tap(700, 200);
  for (const name of ["Run again", "Remove from history"]) await expect(page.locator("[data-history-card]").first().getByRole("button", { name })).toBeVisible();
});

const BUILDER = { "over the map": "[data-builder-top] > *", button: "[data-builder-buttons] button", credit: "[data-map-credit]", card: "[data-builder-pane]" };
const PUBLISHED = { name: "header", button: "[data-viewer-controls] button", credit: "footer", card: "[data-viewer-card]" };

test("a new map opens on its data beside the buttons of a phone, and Fit returns there", async ({ browser, baseURL }) => {
  for (const frame of [UPRIGHT, NARROW]) for (const [name, places] of [["square", SQUARE], ["road", ROAD]] as const) {
    const page = await person(browser, baseURL!, frame);
    await page.goto(`/maps/${at[name].mapId}`);
    await still(page);
    const where = `the ${name} at ${frame.width} × ${frame.height}`;
    expect.soft(await hidden(page, places, frame, BUILDER), `${where}, opened`).toEqual([]);
    await page.getByRole("button", { name: "Zoom in" }).tap();
    await still(page);
    await page.getByRole("button", { name: "Fit to data" }).tap();
    await page.waitForTimeout(1_000);
    await still(page);
    expect.soft(await hidden(page, places, frame, BUILDER), `${where}, fitted`).toEqual([]);
    // And not lost in the middle: it fills most of one direction.
    const on = await onScreen(page, places, frame), wide = Math.max(...on.map(({ x }) => x)) - Math.min(...on.map(({ x }) => x)), high = Math.max(...on.map(({ y }) => y)) - Math.min(...on.map(({ y }) => y));
    expect.soft(Math.max(wide / frame.width, high / frame.height), where).toBeGreaterThan(0.45);
    await closePages();
  }
});

test("a published map opens on its data beside what stands over it", async ({ browser, baseURL }) => {
  for (const frame of [UPRIGHT, NARROW, { width: 844, height: 390 }]) for (const [name, places] of [["square", SQUARE], ["legend", SQUARE], ["road", ROAD]] as const) {
    const { context, page } = await phone(browser, baseURL!, frame);
    await page.goto(`/v/${at[name].token}`);
    await still(page);
    const where = `${name} at ${frame.width} × ${frame.height}`;
    expect.soft(await hidden(page, places, frame, PUBLISHED), `${where}, opened`).toEqual([]);
    await page.getByRole("button", { name: "Zoom in" }).tap();
    await still(page);
    await page.getByRole("button", { name: "Fit to data" }).tap();
    await page.waitForTimeout(1_000);
    await still(page);
    expect.soft(await hidden(page, places, frame, PUBLISHED), `${where}, fitted`).toEqual([]);
    await context.close();
  }
});

const cameraOf = async (page: Page) => JSON.parse((await page.locator("[data-map-camera]").getAttribute("data-map-camera"))!) as { lng: number; lat: number; zoom: number; padding: { left: number; top: number; right: number; bottom: number } };
const storedOf = async (page: Page, mapId: string) => (await (await page.request.get(`/api/maps/${mapId}`)).json()).viewport as { lng: number; lat: number; zoom: number };
/** The camera that has the five trees in the middle of what this padding leaves of a page, 64 pixels of air around them. */
function plainFit(frame: Frame, { left, top, right, bottom }: { left: number; top: number; right: number; bottom: number }) {
  const y = (lat: number) => 256 - (256 / Math.PI) * Math.asinh(Math.tan((lat * Math.PI) / 180)), [north, south] = [y(52.582), y(52.46)];
  const zoom = Math.log2(Math.min((frame.width - left - right - 128) / ((0.2 / 360) * 512), (frame.height - top - bottom - 128) / (south - north)));
  return { lng: 13.4, lat: (Math.atan(Math.sinh(((256 - (north + south) / 2) * Math.PI) / 256)) * 180) / Math.PI, zoom };
}
const near = (is: { lng: number; lat: number; zoom: number }, wanted: { lng: number; lat: number; zoom: number }) =>
  expect([is.lng.toFixed(4), is.lat.toFixed(4), is.zoom.toFixed(3)]).toEqual([wanted.lng.toFixed(4), wanted.lat.toFixed(4), wanted.zoom.toFixed(3)]);

test("in a wide window Fit to data stores the plain view for everybody, whatever stands over the author's map", async ({ browser, baseURL }) => {
  const frame: Frame = { width: 1440, height: 900 };
  const page = await person(browser, baseURL!, frame, DESK);
  await page.goto(`/maps/${at.full.mapId}`);
  await still(page);
  for (const assistant of [false, true]) {
    if (assistant) await page.getByRole("button", { name: "Open assistant" }).first().click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: "Fit to data" }).click();
    await page.waitForTimeout(1_000);
    await still(page);
    const { padding } = await cameraOf(page);
    expect(padding.right > 300, "the assistant has its place beside the map").toBe(assistant);
    await expect.poll(async () => (await storedOf(page, at.full.mapId)).zoom.toFixed(3)).toBe(plainFit(frame, padding).zoom.toFixed(3));
    near(await storedOf(page, at.full.mapId), plainFit(frame, padding));
  }
  // A wide published page frames its data so too, with a legend in the corner or without.
  for (const name of ["square", "legend"] as const) {
    const reader = await person(browser, baseURL!, { width: 900, height: 900 }, DESK);
    await reader.goto(`/v/${at[name].token}`);
    await still(reader);
    near(await cameraOf(reader), plainFit({ width: 900, height: 900 }, { left: 0, top: 0, right: 0, bottom: 0 }));
  }
});

test("Fit on a phone stores nothing: a wide page shows the map as it did before", async ({ browser, baseURL }) => {
  const desk = await person(browser, baseURL!, { width: 1440, height: 900 }, DESK), before = await storedOf(desk, at.road.mapId);
  const page = await person(browser, baseURL!, UPRIGHT);
  await page.goto(`/maps/${at.road.mapId}`);
  await still(page);
  await page.getByRole("button", { name: "Fit to data" }).tap();
  await page.waitForTimeout(1_000);
  await still(page);
  await page.waitForTimeout(1_000);
  expect(await storedOf(desk, at.road.mapId)).toEqual(before);
  // Nobody gave it a view yet: it opens on its data, in the middle of the page.
  await desk.goto(`/v/${at.road.token}`);
  await still(desk);
  const on = await onScreen(desk, ROAD, { width: 1440, height: 900 }), middle = (values: number[]) => Math.round((Math.min(...values) + Math.max(...values)) / 2);
  expect([middle(on.map(({ x }) => x)), middle(on.map(({ y }) => y))]).toEqual([720, 450]);
});

test("on a phone a new map opens on its data above a time strip that comes after it", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, UPRIGHT);
  await page.goto(`/maps/${at.timed.mapId}`);
  await expect(page.locator("[data-testid=timeline]")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1_500);
  await still(page);
  expect(await hidden(page, ROAD, UPRIGHT, { ...BUILDER, strip: "[data-testid=timeline]" })).toEqual([]);
});

test("the assistant's field and its Send are both in view in a low window", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, UPRIGHT);
  await page.goto(`/maps/${at.square.mapId}`);
  await still(page);
  await page.getByRole("button", { name: "Open assistant" }).tap();
  const pane = page.locator("[data-assistant-pane]");
  const field = pane.getByRole("textbox", { name: "Ask the assistant" }), send = pane.getByRole("button", { name: "Send", exact: true });
  await field.tap();
  await page.keyboard.insertText("Which tree?");
  for (const [width, height] of [[390, 420], [390, 460], [390, 500], [360, 340], [360, 640]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(600);
    const sheet = (await page.locator("[data-builder-pane]").boundingBox())!;
    for (const [name, control] of [["field", field], ["Send", send]] as const) {
      const box = (await control.boundingBox())!;
      expect.soft(box.y + box.height, `${name} at ${width} × ${height}`).toBeLessThanOrEqual(sheet.y + sheet.height);
      expect.soft(await answersAt(control, 15), `${name} at ${width} × ${height}`).toBe(true);
    }
    // The row with the map's name stays over the card.
    const top = (await page.locator("[data-builder-top]").boundingBox())!;
    expect.soft(sheet.y, `the card at ${width} × ${height}`).toBeGreaterThanOrEqual(top.y + top.height);
  }
});

test("the builder's card stands on the phone's keyboard", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, UPRIGHT);
  // No browser under test brings a keyboard up: the part that is seen is told
  // smaller, as a phone tells it.
  await page.addInitScript(() => {
    const seen = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1, width: innerWidth });
    Object.defineProperty(window, "visualViewport", { value: seen });
  });
  await page.goto(`/maps/${at.square.mapId}`);
  await still(page);
  await page.getByRole("button", { name: "Open assistant" }).tap();
  const send = page.locator("[data-assistant-pane]").getByRole("button", { name: "Send", exact: true });
  const sheet = page.locator("[data-builder-pane]");
  const was = await expect.poll(async () => Math.round((await sheet.boundingBox())!.height)).toBe(388).then(() => sheet.boundingBox());
  for (const [height, offsetTop] of [[508, 0], [508, 200], [508, 336], [330, 0], [312, 0], [302, 0], [290, 0], [844, 0]]) {
    await page.evaluate(([height, offsetTop]) => { Object.assign(window.visualViewport!, { height, offsetTop }).dispatchEvent(new Event("resize")); }, [height, offsetTop]);
    await page.waitForTimeout(500);
    const box = (await send.boundingBox())!, card = (await sheet.boundingBox())!, seen = `${height} from ${offsetTop}`;
    expect.soft(box.y + box.height, seen).toBeLessThanOrEqual(offsetTop + height);
    expect.soft(card.y, seen).toBeGreaterThanOrEqual(offsetTop);
    // The row over the map ends above the card, or has made room for it.
    const row = await page.locator("[data-builder-top]").boundingBox();
    expect.soft(row ? row.y + row.height : 0, `the top row, ${seen}`).toBeLessThanOrEqual(card.y);
  }
  expect(await sheet.boundingBox(), "as it was, once the keyboard has gone").toEqual(was);
  // On its side a phone keeps less than half of its height.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => { Object.assign(window.visualViewport!, { height: 175, offsetTop: 0 }).dispatchEvent(new Event("resize")); });
  await page.waitForTimeout(500);
  const field = (await page.getByRole("textbox", { name: "Ask the assistant" }).boundingBox())!, under = (await send.boundingBox())!;
  expect(field.y).toBeGreaterThan(0);
  expect(under.y + under.height, "on its side").toBeLessThanOrEqual(175);
});

test("after a message is sent on a phone the keyboard goes, and the conversation is in view", async ({ browser, baseURL }) => {
  // The assistant answers two questions in many lines, with no model behind it.
  const words = (n: number) => Array.from({ length: 12 }, (_, line) => `Answer ${n}, line ${line + 1}.`).join("\n\n");
  for (const wide of [false, true]) {
    const page = await person(browser, baseURL!, wide ? { width: 1280, height: 667 } : { width: 390, height: 667 }, wide ? DESK : {});
    // The phone's keyboard: up for as long as a field has the focus, and over the page.
    if (!wide) await page.addInitScript((whole) => {
      const seen = Object.assign(new EventTarget(), { height: whole, offsetTop: 0, scale: 1, width: 390 });
      Object.defineProperty(window, "visualViewport", { value: seen });
      setInterval(() => {
        const height = document.activeElement?.matches("textarea:enabled, input:enabled") ? whole - 260 : whole;
        if (height !== seen.height) { seen.height = height; seen.dispatchEvent(new Event("resize")); }
      }, 50);
    }, 667);
    let run = 0;
    await page.route(/\/api\/assistant(\/.*)?$/, (route) => {
      const { pathname } = new URL(route.request().url()), method = route.request().method(), id = `run-${run}`;
      if (pathname === "/api/assistant") return route.fulfill({ json: { enabled: true, provider: "openai", model: "a-model", stepBudget: 8 } });
      if (pathname === "/api/assistant/pending") return route.fulfill({ json: { pending: [] } });
      if (pathname === "/api/assistant/runs" && method === "POST") return route.fulfill({ status: 201, json: { id: `run-${++run}`, state: "reserved", text: "", actions: [], incomplete: false } });
      if (pathname === "/api/assistant/messages") return new Promise((done) => setTimeout(() => done(route.fulfill({ contentType: "application/x-ndjson", body: `${JSON.stringify({ type: "message", text: words(run) })}\n` })), 1_200));
      return route.fulfill({ json: { id, state: "completed", text: words(run), actions: [], incomplete: false } });
    });
    await page.goto(`/maps/${at.square.mapId}`);
    await still(page);
    await page.getByRole("button", { name: "Open assistant" }).first().click();
    const pane = page.locator("[data-assistant-pane]"), field = pane.getByRole("textbox", { name: "Ask the assistant" });
    for (const n of [1, 2]) {
      await field.click();
      await field.fill(`Question ${n}`);
      await page.waitForTimeout(500);
      await pane.getByRole("button", { name: "Send", exact: true }).click();
      await page.waitForTimeout(500);
      const inView = async (words: string) => {
        const room = (await pane.locator("[data-transcript]").boundingBox())!, line = (await pane.getByText(words, { exact: true }).boundingBox())!;
        expect(line.y, words).toBeGreaterThanOrEqual(room.y - 1);
        expect(line.y + line.height, words).toBeLessThanOrEqual(room.y + room.height + 1);
      };
      await inView(`Question ${n}`);
      await expect(pane.getByText(`Answer ${n}, line 12.`)).toBeAttached();
      await page.waitForTimeout(800);
      // At a desk the next question can be typed at once.
      expect(await field.evaluate((el) => document.activeElement === el), `${wide ? "at a desk" : "on a phone"}, after answer ${n}`).toBe(wide);
      await inView(`Answer ${n}, line 12.`);
    }
  }
});

test("a tool opens at its first field, however far the list was pushed up", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, UPRIGHT);
  await page.goto(`/maps/${at.square.mapId}`);
  await still(page);
  await page.getByRole("button", { name: "Tools", exact: true }).tap();
  const list = page.locator("[data-operation-picker]"), drawer = page.locator("[data-recipe-drawer]");
  await expect(list).toBeVisible();
  const scrolled = (to?: number) => drawer.evaluate((el, to) => {
    const body = [...el.querySelectorAll<HTMLElement>("div")].find((one) => getComputedStyle(one).overflowY === "auto")!;
    if (to !== undefined) body.scrollTop = to;
    return body.scrollTop;
  }, to);
  const tool = page.locator('[data-operation="centroid"]');
  await expect(tool).toBeVisible();
  await tool.scrollIntoViewIfNeeded();
  await scrolled(10_000);
  const end = await scrolled();
  expect(end).toBeGreaterThan(100);
  await page.locator("[data-operation]:not([data-unavailable])").last().tap();
  await expect(page.getByRole("button", { name: "Back to the tools" })).toBeVisible();
  expect(await scrolled()).toBe(0);
  // Back in the list one goes on where one was.
  await page.getByRole("button", { name: "Back to the tools" }).tap();
  await expect(list).toBeVisible();
  expect(await scrolled()).toBe(end);
});

test("a long value in a pop-up can be read whole on a phone", async ({ browser, baseURL }) => {
  const builder = await person(browser, baseURL!, UPRIGHT);
  const reader = await phone(browser, baseURL!, UPRIGHT);
  for (const [where, page, path] of [["the builder", builder, `/maps/${at.detail.mapId}`], ["a published map", reader.page, `/v/${at.detail.token}`]] as const) {
    await page.goto(path);
    await still(page);
    await page.waitForTimeout(500);
    // The tree in the middle of the map.
    const [, , tree] = await onScreen(page, SQUARE, UPRIGHT);
    await page.touchscreen.tap(tree.x, tree.y);
    const close = page.getByRole("button", { name: "Close pop-up" }), popup = close.locator("..");
    await expect(close).toBeVisible();
    const cut = (text: string) => popup.getByText(text, { exact: true }).evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    expect(await cut(ID), `an ID in ${where}`).toBe(false);
    // Longer than a few lines: the rest comes with a tap.
    expect(await cut(NOTE), `a note in ${where}`).toBe(true);
    await popup.getByText(NOTE, { exact: true }).tap();
    expect(await cut(NOTE), `a tapped note in ${where}`).toBe(false);
    const box = (await popup.boundingBox())!;
    // As wide as its values ask for, wherever on the map it stands.
    expect(box.width, where).toBeGreaterThan(220);
    expect([box.x >= 0, box.y >= 0, box.x + box.width <= 390, box.y + box.height <= 844], where).toEqual([true, true, true, true]);
    await popup.getByText(NOTE, { exact: true }).tap();
    expect(await cut(NOTE), `a note tapped again in ${where}`).toBe(true);
  }
  await reader.context.close();
});

test("the links of the map's credit answer a finger over the builder's card", async ({ browser, baseURL }) => {
  // The last two are low: the card's middle lifts the credit up to the buttons.
  for (const frame of [UPRIGHT, NARROW, { width: 320, height: 568 }, { width: 390, height: 460 }]) {
    const page = await person(browser, baseURL!, frame);
    await page.goto(`/maps/${at.square.mapId}`);
    await still(page);
    const handle = page.getByRole("button", { name: /^Show (more|less)$/ });
    for (const stop of [0, 1]) {
      const links = page.locator("[data-map-credit] a");
      expect(await links.count()).toBeGreaterThan(0);
      for (const link of await links.all()) expect.soft(await answersHigh(link), `${await link.textContent()} at ${frame.width} by ${frame.height}, the card at stop ${stop}`).toBe(true);
      await handle.tap();
      await expect(page.locator("body")).toHaveAttribute("data-builder-sheet", String(stop + 1));
      await page.waitForTimeout(500);
    }
    await closePages();
  }
});
/** A word is as wide as it is: a finger's height is what counts. */
const answersHigh = (link: Locator) => link.evaluate((el) => {
  const { left, top, width, height } = el.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
  return [-20, 0, 20].every((dy) => { const met = document.elementFromPoint(x, y + dy); return met !== null && el.contains(met); });
});

test("the buttons over an SQL result are whole beside the sources, and its map's credit leaves the count free", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, { width: 768, height: 1024 }, DESK);
  await page.goto("/sql");
  await expect(page.locator(".cm-content")).toBeVisible({ timeout: 60_000 });
  await page.locator(".cm-content").click();
  await page.keyboard.insertText(`SELECT * FROM trees_${tag}`);
  await page.getByRole("button", { name: "Run query" }).click();
  const names = ["Add as map layer", "Download", "Save as table"];
  for (const width of [760, 768, 800, 840, 1280]) {
    await page.setViewportSize({ width, height: 1024 });
    await page.waitForTimeout(300);
    const card = (await page.getByRole("button", { name: names[2] }).evaluate((el) => { const { right } = el.closest("section, [data-results], div[class*=resultsCard]")!.getBoundingClientRect(); return right; }));
    const boxes = [];
    for (const name of names) boxes.push((await page.getByRole("button", { name }).boundingBox())!);
    for (const [i, box] of boxes.entries()) expect.soft(box.x + box.width, `${names[i]} at ${width}`).toBeLessThanOrEqual(card - 8);
    // One row wherever they fit in one.
    if (width >= 840) expect.soft(new Set(boxes.map(({ y }) => y)).size, `${width}`).toBe(1);
  }
  await page.getByRole("tab", { name: "Map", exact: true }).click();
  const count = page.getByText("5 features", { exact: true });
  await expect(count).toBeVisible();
  for (const width of [768, 1000, 1280]) {
    await page.setViewportSize({ width, height: 1024 });
    await page.waitForTimeout(500);
    const credit = page.locator(".maplibregl-ctrl-attrib");
    // Open, as it comes, and whatever the basemap's owner is called.
    await credit.evaluate((el) => { el.classList.remove("maplibregl-attrib-empty"); el.classList.add("maplibregl-compact", "maplibregl-compact-show"); el.setAttribute("open", ""); el.querySelector(".maplibregl-ctrl-attrib-inner")!.textContent = "OpenFreeMap © OpenMapTiles Data from OpenStreetMap"; });
    const a = (await credit.boundingBox())!, b = (await count.locator("..").boundingBox())!;
    expect.soft(a.width, `${width}`).toBeGreaterThan(200);
    expect.soft(a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height, `at ${width}: ${JSON.stringify([a, b])}`).toBe(true);
  }
});
