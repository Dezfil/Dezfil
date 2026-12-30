// A published map on a phone, and in any frame as small: no part covers
// another when the page opens, one card holds the time strip, the legend and
// the widget cards, and a finger or a keyboard can reach all of it. Measured
// on four maps (a legend alone, everything at once, a long name, nothing but
// the map) in the shapes a phone has. A wide page keeps its corners.
//
// Run against a fresh scratch instance.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { isAllowedConsoleError } from "./console-allowlist";
import { routeHouse, trackConsole } from "./support";
import {
  DATA_BOX, Finger, GRADES, KINDS, LONG_NAME, ROWS, answered, covering, dayOf, offScreen, onScreen, openView, partsOf, phone, pointOf, publishFour, settled, tooSmall, type Frame, type MapKind, type Part,
} from "./small-screen-support";

const UPRIGHT: Frame = { width: 390, height: 844 };
const SMALL: Frame = { width: 360, height: 640 };
const SIDE: Frame = { width: 844, height: 390 };

let maps: Record<MapKind, { token: string; mapId: string; layerId: string }>;
const open: BrowserContext[] = [];

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ baseURL, storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL!).origin } });
  await routeHouse(context, { basemapStyleStub: true });
  maps = await publishFour(await context.newPage(), Date.now().toString(36));
  await context.close();
});

test.afterEach(async () => {
  for (const context of open.splice(0)) await context.close();
});

/** A reader's phone, closed when the test ends. */
async function reader(browser: Parameters<typeof phone>[0], baseURL: string, viewport: Frame, extra = {}): Promise<Page> {
  const { context, page } = await phone(browser, baseURL, viewport, extra);
  open.push(context);
  return page;
}

const card = (page: Page) => page.locator("[data-viewer-card]");
const handle = (page: Page) => page.getByRole("button", { name: /^Show (more|less)$/ });
const list = (page: Page) => page.locator("[data-viewer-list]");
const stopOf = async (page: Page) => Number(await card(page).getAttribute("data-stop"));
const stopsOf = async (page: Page) => Number(await card(page).getAttribute("data-stops"));
const heightOf = async (page: Page) => Math.round((await card(page).boundingBox())!.height);
const middleOf = async (at: Locator) => {
  const box = (await at.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const named = (parts: Part[], name: string) => parts.find((p) => p.name === name);
/** The card brought to a stop with the keyboard, and at rest there. */
async function standAt(page: Page, stop: number) {
  await handle(page).focus();
  for (let i = 0; i < 6 && (await stopOf(page)) !== stop; i++) await page.keyboard.press((await stopOf(page)) < stop ? "ArrowUp" : "ArrowDown");
  expect(await stopOf(page)).toBe(stop);
  return settled(page);
}

for (const frame of [UPRIGHT, SMALL, SIDE]) {
  test(`at ${frame.width} × ${frame.height} no part covers another or leaves the screen`, async ({ browser, baseURL }) => {
    const page = await reader(browser, baseURL!, frame);
    const errors = trackConsole(page);
    for (const kind of KINDS) {
      const parts = await openView(page, maps[kind].token);
      const there = parts.map((p) => p.name);
      expect(there, kind).toEqual(expect.arrayContaining(["name", "credit", "button Zoom in", "button Fit to data", "button Basemap"]));
      if (kind === "legend" || kind === "long") expect(there, kind).toContain("legend");
      if (kind === "full") expect(there, kind).toContain("time strip");
      expect.soft(covering(parts), `${kind}: parts that cover each other`).toEqual([]);
      expect.soft(offScreen(parts, frame), `${kind}: parts that leave the screen`).toEqual([]);
    }
    expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
  });
}

test("the card holds the time strip, the legend and the widget cards in that order, and the strip stays", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.full.token);
  await standAt(page, (await stopsOf(page)) - 1);
  const order = await card(page).evaluate((el) =>
    [...el.querySelectorAll("[data-testid=timeline], [data-map-legend], [data-widget-card]")].map((part) =>
      part.getAttribute("data-widget-card") ?? (part.matches("[data-map-legend]") ? "legend" : "time strip")));
  expect(order).toEqual(["time strip", "legend", "formula", "histogram", "category", "note"]);

  const strip = page.getByTestId("timeline");
  const before = await strip.boundingBox();
  await list(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('[data-widget-card="note"]')).toBeInViewport();
  expect(await strip.boundingBox()).toEqual(before);
  await expect(strip).toBeInViewport({ ratio: 1 });
});

test("the handle follows the finger and rests at the nearest stop; a quick pull goes to the next", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.full.token);
  const finger = await Finger.on(page);
  const count = await stopsOf(page);
  expect(count).toBe(4);
  // Every visit begins at the same stop, whatever the last one left.
  expect(await stopOf(page)).toBe(1);
  const heights: number[] = [];
  for (let i = 0; i < count; i++) { await standAt(page, i); heights.push(await heightOf(page)); }
  await standAt(page, 1);

  const from = await middleOf(handle(page));
  await finger.down(from.x, from.y);
  await finger.move(from.x, from.y - 20);
  await finger.move(from.x, from.y - 57);
  // Under the finger, not on its way to it.
  await expect.poll(() => heightOf(page)).toBe(heights[1] + 57);
  await finger.up(200);
  await expect.poll(() => heightOf(page), "nearest: back where it was").toBe(heights[1]);

  const most = heights[2] - heights[1] - 20;
  await finger.pull(from, { x: from.x, y: from.y - most }, { hold: 200 });
  await expect.poll(() => heightOf(page), "nearest: the stop above").toBe(heights[2]);

  let at = await middleOf(handle(page));
  await finger.pull(at, { x: at.x, y: at.y - 40 }, { steps: 4 });
  await expect.poll(() => heightOf(page), "a quick pull up").toBe(heights[3]);
  at = await middleOf(handle(page));
  await finger.pull(at, { x: at.x, y: at.y + 40 }, { steps: 4 });
  await expect.poll(() => heightOf(page), "a quick pull down").toBe(heights[2]);

  // The list under the handle scrolls by itself, and the card stands still.
  const row = await middleOf(page.locator('[data-widget-card="histogram"]'));
  await finger.pull({ x: row.x, y: Math.min(row.y, 780) }, { x: row.x, y: Math.min(row.y, 780) - 120 }, { steps: 10 });
  await expect.poll(() => list(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(40);
  expect(await heightOf(page)).toBe(heights[2]);
});

test("a tap on the handle steps up, and from the top back down", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.full.token);
  for (const [stop, says, expanded] of [[2, "Show more", "true"], [3, "Show less", "true"], [1, "Show more", "false"]] as const) {
    const at = await middleOf(handle(page));
    await page.touchscreen.tap(at.x, at.y);
    await expect(card(page)).toHaveAttribute("data-stop", String(stop));
    await expect(handle(page)).toHaveAccessibleName(says);
    await expect(handle(page)).toHaveAttribute("aria-expanded", expanded);
    await settled(page);
  }
});

test("the keyboard moves the card, and what it hides comes up when Tab reaches it", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.full.token);
  await expect(page.getByRole("region", { name: "Time, legend and widgets" })).toBeVisible();
  await handle(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(card(page)).toHaveAttribute("data-stop", "0");
  await page.keyboard.press("ArrowDown");
  await expect(card(page)).toHaveAttribute("data-stop", "0");
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveAttribute("data-stop", "1");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(card(page)).toHaveAttribute("data-stop", "3");
  await expect(handle(page)).toBeFocused();

  await standAt(page, 0);
  const row = page.locator('[data-widget-card="category"] button').first();
  for (let i = 0; i < 12 && !(await row.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(row).toBeFocused();
  await expect(card(page)).toHaveAttribute("data-stop", "1");
  await settled(page);
  await expect(row).toBeInViewport();
});

for (const frame of [UPRIGHT, SMALL]) {
  test(`at ${frame.width} × ${frame.height} the highest stop leaves the name and the credit, the ones under it every button`, async ({ browser, baseURL }) => {
    const page = await reader(browser, baseURL!, frame);
    for (const kind of ["legend", "full", "long"] as const) {
      await openView(page, maps[kind].token);
      const last = (await stopsOf(page)) - 1;
      for (let stop = 0; stop <= last; stop++) {
        const parts = await standAt(page, stop);
        const over = covering(parts);
        const at = `${kind} at stop ${stop} of ${last}`;
        expect.soft(stop < last ? over : over.filter((pair) => /\b(name|credit)\b/.test(pair)), at).toEqual([]);
        expect.soft(offScreen(parts, frame), at).toEqual([]);
        await expect(page.locator("footer")).toBeInViewport({ ratio: 1 });
        await expect(page.locator("header")).toBeInViewport({ ratio: 1 });
      }
    }
  });
}

test("a map with nothing to say has no card, and a short legend has one without a handle", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.bare.token);
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator("[data-map-legend]")).toHaveCount(0);

  // The same map, its one layer in one colour: a single row.
  await page.route(`**/api/published/${maps.legend.token}`, async (route) => {
    const response = await route.fetch();
    const view = await response.json();
    view.layers[0].style.fill = { type: "constant", color: { r: 31, g: 119, b: 180, a: 0.9 } };
    await route.fulfill({ response, json: view });
  });
  const parts = await openView(page, maps.legend.token);
  await expect(card(page)).toHaveAttribute("data-stops", "1");
  await expect(handle(page)).toHaveCount(0);
  expect(covering(parts)).toEqual([]);
  const [box, legend] = [named(parts, "the card")!, named(parts, "legend")!];
  expect(box.bottom - box.top, "as high as the legend and its air").toBeLessThanOrEqual(legend.bottom - legend.top + 14);
});

for (const frame of [UPRIGHT, SIDE]) {
  test(`at ${frame.width} × ${frame.height} a long name shows two lines, and all of it on a tap`, async ({ browser, baseURL }) => {
    const page = await reader(browser, baseURL!, frame);
    const parts = await openView(page, maps.long.token);
    const name = page.locator("header").getByRole("button");
    await expect(name).toHaveAttribute("aria-expanded", "false");
    expect(named(parts, "name")!.bottom - named(parts, "name")!.top).toBeLessThan(70);
    await name.tap();
    await expect(name).toHaveAttribute("aria-expanded", "true");
    const whole = name.getByText(LONG_NAME, { exact: true }).last();
    await expect(whole).toBeInViewport({ ratio: 1 });
    const { shown, held } = await whole.evaluate((el) => ({ shown: el.clientHeight, held: el.scrollHeight }));
    expect(held).toBeLessThanOrEqual(shown);
    expect(shown).toBeGreaterThan(70);
    // Nothing else on the page has moved.
    expect((await settled(page)).filter((p) => p.name !== "name")).toEqual(parts.filter((p) => p.name !== "name"));
    await name.tap();
    await expect(name).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(LONG_NAME);

    await openView(page, maps.legend.token);
    await expect(page.locator("header").getByRole("button"), "a short name is not a control").toHaveCount(0);
  });
}

test("on its side the card stands at the right, as high as the screen", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, SIDE);
  const parts = await openView(page, maps.full.token);
  const box = named(parts, "the card")!;
  expect(box.left).toBeGreaterThan(SIDE.width / 2);
  expect(SIDE.width - box.right).toBe(8);
  expect(box.top).toBeLessThan(20);
  for (const p of parts.filter((p) => /^(name|credit|button)/.test(p.name))) expect(p.right, p.name).toBeLessThan(box.left);
  await handle(page).tap();
  await expect(card(page)).toHaveAttribute("data-stop", "0");
  await expect(page.getByTestId("timeline")).toBeInViewport({ ratio: 1 });
});

for (const frame of [UPRIGHT, SIDE]) {
  test(`at ${frame.width} × ${frame.height} every control is 44 pixels to a finger`, async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    const page = await reader(browser, baseURL!, frame);
    await openView(page, maps.full.token);
    await standAt(page, frame === SIDE ? 1 : 2);
    // The card's menu stands on a card that carries a selection.
    await page.locator('[data-widget-card="category"] button').first().tap();
    await expect(page.getByRole("button", { name: "Widget menu" })).toHaveCount(1);
    // A link in an author's own text is that text.
    expect(await tooSmall(page, "[data-published-view]", '[data-widget-card="note"]')).toEqual([]);

    await page.getByRole("button", { name: "Widget menu" }).tap();
    const clear = page.getByRole("menuitem", { name: "Clear selection" });
    expect((await clear.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await clear.tap();
    await expect(page.locator('[data-widget-card="category"] button[data-active]')).toHaveCount(5);
  });
}

test("the page opens on the data, Fit returns to it, and moving the card moves no map", async ({ browser, baseURL }) => {
  for (const frame of [UPRIGHT, SMALL, SIDE]) {
    const page = await reader(browser, baseURL!, frame);
    for (const kind of ["full", "long", "bare"] as const) {
      const parts = await openView(page, maps[kind].token);
      const { west, south, east, north } = DATA_BOX;
      const corners = () => onScreen(page, [[west, north], [east, south]], frame);
      const camera = () => page.locator("[data-map-camera]").getAttribute("data-map-camera");
      const clear = async (when: string) => {
        const [nw, se] = await corners();
        const at = `${kind} at ${frame.width} × ${frame.height}, ${when}`;
        // 6 for the dots themselves.
        expect.soft(nw.y - 6, `${at}: under the name`).toBeGreaterThan(named(parts, "name")!.bottom);
        expect.soft(se.y + 6, `${at}: over the credit`).toBeLessThan(named(parts, "credit")!.top);
        expect.soft(nw.x - 6, `${at}: left edge`).toBeGreaterThan(0);
        const box = named(parts, "the card");
        if (box && box.left > 20) expect.soft(se.x + 6, `${at}: beside the card`).toBeLessThan(box.left);
        else {
          expect.soft(se.x + 6, `${at}: right edge`).toBeLessThan(frame.width);
          if (box) expect.soft(se.y + 6, `${at}: over the card`).toBeLessThan(box.top);
        }
        // And not lost in the middle: it fills one of the two directions.
        expect.soft(Math.max((se.x - nw.x) / frame.width, (se.y - nw.y) / frame.height), `${at}: its size`).toBeGreaterThan(0.3);
      };
      await expect.poll(async () => { const a = await camera(); await page.waitForTimeout(150); return a === (await camera()); }).toBe(true);
      await clear("opened");
      if (kind === "bare") continue;
      const before = await camera();
      const last = (await stopsOf(page)) - 1;
      for (const stop of [last, 0]) { await standAt(page, stop); expect(await camera(), `the card at stop ${stop}`).toBe(before); }
      await page.getByRole("button", { name: "Zoom out" }).tap();
      await expect.poll(camera).not.toBe(before);
      await page.waitForTimeout(500);
      // The card is at its lowest now; Fit still keeps the room it opened with.
      await page.getByRole("button", { name: "Fit to data" }).tap();
      await expect.poll(async () => { const a = await camera(); await page.waitForTimeout(150); return a === (await camera()); }).toBe(true);
      await clear("fitted");
    }
  }
});

test("two handles that nearly touch are still two to a finger", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.full.token);
  await standAt(page, 2);
  const finger = await Finger.on(page);
  const value = async (handle: Locator) => Number(await handle.getAttribute("aria-valuenow"));
  for (const [start, end] of [["Window start", "Window end"], ["Depth in metres range start", "Depth in metres range end"]].map((pair) => pair.map((name) => page.getByRole("slider", { name })))) {
    await start.scrollIntoViewIfNeeded();
    // Where a handle is drawn; its reach goes further to one side.
    const at = (one: Locator) => one.evaluate((el: HTMLElement) => {
      const track = el.offsetParent!.getBoundingClientRect(), own = el.getBoundingClientRect();
      return { x: track.left + (parseFloat(el.style.left) / 100) * track.width, y: own.top + own.height / 2 };
    });
    const whole = [await at(start), await at(end)];
    const drag = async (one: Locator, to: number) => {
      const from = await at(one);
      await finger.pull(from, { x: to, y: from.y }, { hold: 60 });
      // The strip's window changes what the histogram counts, and with it
      // the range its handles stand in.
      await answered(page);
    };
    // Close together in the middle: nine pixels, less than a handle's reach.
    const middle = (whole[0].x + whole[1].x) / 2;
    await drag(start, middle);
    await drag(end, middle + 9);
    const apart = async () => (await at(end)).x - (await at(start)).x;
    await expect.poll(apart).toBeLessThan(12);
    expect(await apart(), "two handles, not one on the other").toBeGreaterThan(4);
    const was = [await value(start), await value(end)];
    await drag(start, middle - 40);
    await expect.poll(() => value(start), "the start follows").toBeLessThan(was[0]);
    expect(await value(end), "the end stays").toBe(was[1]);
    await drag(start, middle);
    const now = [await value(start), await value(end)];
    await drag(end, middle + 50);
    await expect.poll(() => value(end), "the end follows").toBeGreaterThan(now[1]);
    expect(await value(start), "the start stays").toBe(now[0]);
  }
});

test("a filter made on a card or on the time strip lives through a turn", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.full.token);
  const count = page.locator('[data-widget-card="formula"]');
  await expect(count).toContainText("80");
  await standAt(page, 2);
  const row = page.locator('[data-widget-card="category"] button').first();
  const words = (await row.textContent())!;
  const taken = GRADES.find((grade) => words.startsWith(grade));
  expect(taken, words).toBeDefined();
  await row.tap();
  await expect(count).toContainText("64");
  await expect(row).not.toHaveAttribute("data-active", "");
  const start = page.getByRole("slider", { name: "Window start" });
  const from = await middleOf(start);
  await (await Finger.on(page)).pull(from, { x: from.x + 60, y: from.y }, { hold: 100 });
  const window = page.getByTestId("timeline-window");
  const chosen = await window.textContent();
  expect(chosen).not.toMatch(/^Jan 1, 2020/);
  // The numbers follow the strip: of the rows from its start on, those of
  // the grades still counted. Every fifth row has the grade taken out.
  const since = Number(await start.getAttribute("aria-valuenow"));
  const inWindow = Array.from({ length: ROWS }, (_, i) => i).filter((i) => dayOf(i) >= since);
  const counted = inWindow.filter((i) => GRADES[i % GRADES.length] !== taken).length;
  expect(inWindow.length).toBeLessThan(ROWS);
  const said = `${counted} wells`, before = `filtered from ${inWindow.length}`;

  for (const frame of [SIDE, UPRIGHT, { width: 1280, height: 800 }]) {
    await page.setViewportSize(frame);
    await settled(page);
    await expect(count, `${frame.width} wide`).toContainText(said);
    await expect(count, `${frame.width} wide`).toContainText(before);
    await expect(row).not.toHaveAttribute("data-active", "");
    await expect(window).toHaveText(chosen!);
  }
});

test("a playing time strip plays on through a turn, and stops where it was when the layout changes", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.full.token);
  const window = page.getByTestId("timeline-window");
  await page.getByRole("button", { name: "Play", exact: true }).tap();
  await expect(window).not.toHaveText(/^Jan 1, 2020/);
  await page.setViewportSize(SIDE);
  await expect(page.locator("[data-viewer-small=side]")).toHaveCount(1);
  const turned = await window.textContent();
  await expect(window, "it plays on").not.toHaveText(turned!);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator("[data-viewer-small]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  const kept = await window.textContent();
  expect(kept, "not back at the start").not.toMatch(/^Jan 1, 2020/);
  await page.waitForTimeout(300);
  await expect(window).toHaveText(kept!);
});

test("a turned phone fits a map nobody has moved, and leaves one that was moved", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.legend.token);
  const camera = async () => JSON.parse((await page.locator("[data-map-camera]").getAttribute("data-map-camera"))!) as { lng: number; lat: number; zoom: number };
  const still = () => expect.poll(async () => { const a = JSON.stringify(await camera()); await page.waitForTimeout(150); return a === JSON.stringify(await camera()); }).toBe(true);
  await still();
  await page.setViewportSize(SIDE);
  await page.waitForTimeout(1_200);
  await still();
  const parts = await settled(page);
  const [nw, se] = await onScreen(page, [[DATA_BOX.west, DATA_BOX.north], [DATA_BOX.east, DATA_BOX.south]], SIDE);
  expect(nw.y).toBeGreaterThan(named(parts, "name")!.bottom);
  expect(se.y).toBeLessThan(SIDE.height);
  expect(se.x).toBeLessThan(named(parts, "the card")!.left);

  await page.getByRole("button", { name: "Zoom in" }).tap();
  await page.waitForTimeout(500);
  await still();
  const moved = await camera();
  await page.setViewportSize(UPRIGHT);
  await page.waitForTimeout(1_200);
  const after = await camera();
  expect(after.zoom).toBeCloseTo(moved.zoom, 6);
  expect(after.lng).toBeCloseTo(moved.lng, 6);
});

test("an embed in a small frame has the same layout, without the buttons an embed never has", async ({ browser, baseURL }) => {
  for (const frame of [{ width: 358, height: 480 }, { width: 600, height: 420 }, { width: 400, height: 300 }]) {
    const page = await reader(browser, baseURL!, frame);
    for (const kind of KINDS) {
      const parts = await openView(page, maps[kind].token, "?embed=1");
      expect.soft(covering(parts), `${kind} at ${frame.width} × ${frame.height}`).toEqual([]);
      expect.soft(offScreen(parts, frame), `${kind} at ${frame.width} × ${frame.height}`).toEqual([]);
      expect(parts.filter((p) => p.group === "buttons").map((p) => p.name)).toEqual(["button Zoom in", "button Zoom out", "button Point north", "button Fit to data"]);
      await expect(card(page)).toHaveCount(kind === "bare" ? 0 : 1);
    }
  }
});

test("the notes of what is wrong stand beside the buttons, to be read, and cover nothing", async ({ browser, baseURL }) => {
  for (const frame of [UPRIGHT, SMALL, SIDE]) {
    const page = await reader(browser, baseURL!, frame);
    await page.route(`**/api/published/${maps.full.token}`, async (route) => {
      const response = await route.fetch();
      const view = await response.json();
      const [layer] = view.layers;
      view.layers.push(
        { ...layer, id: "building", name: "Canals", inLegend: false, liveFilters: [], render: { layerId: "building", ok: true, mode: "tiled", geometryType: "POINT", tiles: { state: "building" } } },
        { ...layer, id: "failed", name: "Rivers and the land between them", inLegend: false, liveFilters: [], render: { layerId: "failed", ok: false, error: { code: "query_failed", message: "failed" } } },
      );
      await route.fulfill({ response, json: view });
    });
    const parts = await openView(page, maps.full.token);
    const at = `${frame.width} × ${frame.height}`;
    const preparing = page.getByText("preparing tiles…", { exact: true });
    const failure = page.locator("[data-layer-failed]");
    for (const note of [preparing, failure]) {
      await expect(note, at).toBeInViewport({ ratio: 1 });
      expect(await note.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), at).toBeGreaterThanOrEqual(12);
    }
    expect(named(parts, "failure"), at).toBeTruthy();
    expect(named(parts, "retry"), at).toBeTruthy();
    expect.soft(covering(parts), at).toEqual([]);
    expect.soft(offScreen(parts, frame), at).toEqual([]);
    const box = (await preparing.boundingBox())!;
    expect(covering([...parts, { name: "preparing", group: "notes", left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height }]), at).toEqual([]);
    expect((await page.locator("[data-layer-retry]").boundingBox())!.height, at).toBeGreaterThanOrEqual(44);
    // The highest stop is the credit's: it is read there, notes or none.
    if (frame !== SIDE) {
      const highest = await standAt(page, (await stopsOf(page)) - 1);
      expect.soft(covering(highest).filter((pair) => /\bcredit\b/.test(pair)), at).toEqual([]);
    }
  }
});

test("the card on a missing layer keeps to its room in the smallest frames, and all of it can be reached", async ({ browser, baseURL }) => {
  for (const frame of [{ width: 358, height: 480 }, { width: 400, height: 300 }]) {
    const page = await reader(browser, baseURL!, frame);
    for (const kind of ["legend", "bare"] as const) {
      const at = `${kind} at ${frame.width} × ${frame.height}`;
      await page.route(`**/api/published/${maps[kind].token}`, async (route) => {
        const response = await route.fetch();
        const view = await response.json();
        view.layers.push({ ...view.layers[0], id: "slow", name: "Rivers and the land between them", inLegend: false, liveFilters: [], render: { layerId: "slow", ok: false, error: { code: "query_timeout", message: "failed" } } });
        await route.fulfill({ response, json: view });
      });
      const parts = await openView(page, maps[kind].token, "?embed=1");
      expect(named(parts, "failure"), at).toBeTruthy();
      expect.soft(covering(parts), at).toEqual([]);
      expect.soft(offScreen(parts, frame), at).toEqual([]);
      const again = page.locator("[data-layer-retry]");
      await again.scrollIntoViewIfNeeded();
      await expect(again, at).toBeInViewport();
      expect(await page.evaluate(() => document.scrollingElement!.scrollTop), at).toBe(0);
    }
  }
});

test("a pop-up stays on the screen, and its close is a finger wide", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT);
  await openView(page, maps.legend.token);
  await page.waitForTimeout(1_200);
  // The dots a finger can reach that lie closest to each edge, and to the
  // map's buttons.
  const parts = await partsOf(page);
  const dots = (await onScreen(page, Array.from({ length: 80 }, (_, row) => pointOf(row)), UPRIGHT))
    .filter(({ x, y }) => parts.every((p) => x < p.left - 9 || x > p.right + 9 || y < p.top - 9 || y > p.bottom + 9));
  const buttons = parts.filter((p) => p.group === "buttons");
  const foot = Math.max(...buttons.map((p) => p.bottom));
  const by = (far: (dot: { x: number; y: number }) => number) => [...dots].sort((a, b) => far(a) - far(b))[0];
  // One dot may be two of these, and two taps on it in a row would zoom.
  for (const dot of new Set([by((d) => d.x), by((d) => -d.x), by((d) => d.y), by((d) => (d.y < foot ? d.x : 1_000 + d.x))])) {
    await page.touchscreen.tap(dot.x, dot.y);
    const close = page.getByRole("button", { name: "Close pop-up" });
    await expect(close).toBeVisible();
    const box = (await close.locator("..").boundingBox())!;
    const name = (await page.locator("header").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(UPRIGHT.width);
    expect(box.y).toBeGreaterThanOrEqual(name.y + name.height);
    const popup: Part = { name: "pop-up", group: "pop-up", left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
    expect(covering([popup, ...buttons])).toEqual([]);
    const reach = (await close.boundingBox())!;
    expect(Math.min(reach.width, reach.height)).toBeGreaterThanOrEqual(44);
    await close.tap();
    await expect(close).toHaveCount(0);
  }
});

test("reduced motion: the card is where it goes at once", async ({ browser, baseURL }) => {
  const page = await reader(browser, baseURL!, UPRIGHT, { reducedMotion: "reduce" });
  await openView(page, maps.full.token);
  const low = await heightOf(page);
  const heights = await page.evaluate(async () => {
    const card = document.querySelector("[data-viewer-card]")!;
    const seen: number[] = [];
    document.querySelector<HTMLElement>('button[aria-label="Show more"]')!.click();
    for (let i = 0; i < 12; i++) { await new Promise(requestAnimationFrame); seen.push(Math.round(card.getBoundingClientRect().height)); }
    return [...new Set(seen)];
  });
  expect(heights.filter((h) => h !== low)).toHaveLength(1);
});

test("a wide page keeps its corners, and the app's own embed code has them from 900 wide", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  open.push(context);
  await routeHouse(context, { basemapStyleStub: true });
  const page = await context.newPage();
  const small = page.locator("[data-viewer-small]");
  for (const [width, height, shape] of [
    [1280, 800, null], [640, 900, null], [639, 900, "foot"], [700, 480, null], [700, 479, "side"], [1200, 480, null], [960, 400, null], [959, 400, "side"],
  ] as const) {
    await page.setViewportSize({ width, height });
    await openView(page, maps.full.token);
    await expect(small, `${width} × ${height}`).toHaveCount(shape ? 1 : 0);
    if (shape) await expect(small).toHaveAttribute("data-viewer-small", shape);
    await expect(card(page)).toHaveCount(shape ? 1 : 0);
  }
  // The code the publish panel hands out, in a page of another site.
  await page.setViewportSize({ width: 1280, height: 900 });
  let width = 0;
  let height = 480;
  const site = createServer((_, answer) => {
    answer.setHeader("content-type", "text/html");
    answer.end(`<!doctype html><div style="width:${width}px"><iframe src="${baseURL}/v/${maps.full.token}?embed=1" width="100%" height="${height}" style="border:0" title="Boreholes" loading="lazy" allowfullscreen></iframe></div>`);
  });
  await new Promise<void>((ready) => site.listen(0, "127.0.0.1", ready));
  const host = new URL(baseURL!).hostname === "127.0.0.1" ? "localhost" : "127.0.0.1";
  for (const [wide, high, shape] of [
    [600, 480, "foot"], [640, 480, "side"], [700, 480, "side"], [899, 480, "side"], [900, 480, null], [1200, 480, null],
    [800, 800, "foot"], [800, 600, "side"], [700, 900, "foot"],
  ] as const) {
    width = wide;
    height = high;
    await page.goto(`http://${host}:${(site.address() as AddressInfo).port}/`);
    const frame = page.frameLocator("iframe");
    await expect(frame.locator(".maplibregl-canvas")).toBeVisible({ timeout: 60_000 });
    await expect(frame.getByTestId("timeline")).toBeVisible();
    const form = frame.locator("[data-viewer-small]");
    await expect(form, `an embed ${wide} × ${high}`).toHaveCount(shape ? 1 : 0);
    if (!shape) continue;
    await expect(form).toHaveAttribute("data-viewer-small", shape);
    // The card stays inside the frame, and is no higher than what it holds.
    const inside = await frame.locator("[data-viewer-card]").evaluate((element) => {
      const box = element.getBoundingClientRect();
      const list = element.querySelector("[data-viewer-list]")!;
      return { top: box.top, room: list.clientHeight - list.firstElementChild!.getBoundingClientRect().height };
    });
    expect(inside.top, `an embed ${wide} × ${high}`).toBeGreaterThanOrEqual(0);
    expect(inside.room, `an embed ${wide} × ${high}`).toBeLessThanOrEqual(1);
  }
  site.close();
});

test("the parts of a page are read the same way in both layouts", async ({ browser, baseURL }) => {
  // The suite's own measure: it sees the parts of a wide page too, and finds
  // them clear of each other there.
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, storageState: { cookies: [], origins: [] } });
  open.push(context);
  await routeHouse(context, { basemapStyleStub: true });
  const page = await context.newPage();
  await openView(page, maps.full.token);
  const parts = await partsOf(page);
  expect(parts.map((p) => p.name)).toEqual(expect.arrayContaining(["name", "credit", "time strip", "legend", "card formula", "card note", "button Zoom in"]));
  expect(covering(parts)).toEqual([]);
});
