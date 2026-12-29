// The map builder on a phone: the map has the screen, the panel is one card
// over it that a tab, the handle or a finger brings up, Tools and the
// assistant come up in the same card, and looking at a map from a phone does
// not move the view it opens at for everybody. Measured in the shapes a phone
// has. A wide window keeps the panel beside the map.
//
// Run against a fresh scratch instance.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { isAllowedConsoleError } from "./console-allowlist";
import { addLayer, createMap, layerSaveArrived, readLayer, trackConsole } from "./support";
import { Finger, covering, offScreen, phone, pointOf, publishFour, onScreen, tooSmall, type Frame, type MapKind, type Part } from "./small-screen-support";

const UPRIGHT: Frame = { width: 390, height: 844 };
const SMALL: Frame = { width: 360, height: 640 };
const SIDE: Frame = { width: 844, height: 390 };

let maps: Record<MapKind, { token: string; mapId: string; layerId: string }>;
const open: BrowserContext[] = [];
const signedIn = (baseURL: string) => ({ storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin } });

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const { context, page } = await phone(browser, baseURL!, { width: 1280, height: 800 }, { ...signedIn(baseURL!), isMobile: false, hasTouch: false });
  maps = await publishFour(page, `b${Date.now().toString(36)}`);
  await context.close();
});

test.afterEach(async () => {
  for (const context of open.splice(0)) await context.close();
});

/** The builder of a map in a signed-in person's phone. */
async function builder(browser: Browser, baseURL: string, viewport: Frame, mapId: string, extra = {}): Promise<Page> {
  const { context, page } = await phone(browser, baseURL, viewport, { ...signedIn(baseURL), ...extra });
  open.push(context);
  await page.goto(`/maps/${mapId}`);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 60_000 });
  return page;
}

const card = (page: Page) => page.locator("[data-builder-pane]");
const handle = (page: Page) => page.getByRole("button", { name: /^Show (more|less)$/ });
const tab = (page: Page, name: string) => page.getByRole("tab", { name });
const heightOf = async (page: Page) => Math.round((await card(page).boundingBox())!.height);
const stopOf = (page: Page) => page.locator("body").getAttribute("data-builder-sheet");

/** A computer's window: a mouse, and no finger. */
const DESK = { isMobile: false, hasTouch: false };
/** The camera the map was last painted from. */
const cameraOf = async (page: Page) =>
  JSON.parse((await page.locator("[data-map-camera]").getAttribute("data-map-camera"))!) as { lng: number; lat: number; zoom: number };
const viewOf = async (page: Page, mapId: string) =>
  (await (await page.request.get(`/api/maps/${mapId}`)).json()).viewport as { lng: number; lat: number; zoom: number };
/** The view a map opens at for everybody, set as a wide window sets it. */
async function frame(browser: Browser, baseURL: string, mapId: string, viewport: object): Promise<void> {
  const { context, page } = await phone(browser, baseURL, { width: 1280, height: 800 }, { ...signedIn(baseURL), ...DESK });
  open.push(context);
  await page.goto("/maps");
  expect((await page.request.patch(`/api/maps/${mapId}`, { data: { viewport } })).ok()).toBe(true);
}
/** The views this page saves from now on. */
function viewsSaved(page: Page): string[] {
  const saved: string[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.postData()?.includes("viewport")) saved.push(r.postData()!); });
  return saved;
}

/** What stands over the map, each by its own box. */
async function partsOf(page: Page): Promise<Part[]> {
  const parts: Part[] = [];
  const add = async (name: string, selector: string) => {
    const boxes = await page.locator(selector).evaluateAll((found) => found.map((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      return { left, top, right, bottom, label: el.getAttribute("aria-label") ?? "" };
    }));
    for (const { label, ...box } of boxes) parts.push({ name: `${name} ${label}`.trim(), group: name, ...box });
  };
  await add("over the map", "[data-builder-top] > *");
  await add("button", "[data-builder-buttons] button");
  await add("time strip", "[data-testid=timeline]");
  await add("credit", "[data-map-credit]");
  await add("card", "[data-builder-pane]");
  return parts;
}

for (const frame of [UPRIGHT, SMALL, SIDE]) {
  test(`at ${frame.width} × ${frame.height} the map has the screen, and nothing over it covers another part`, async ({ browser, baseURL }) => {
    const page = await builder(browser, baseURL!, frame, maps.full.mapId);
    const errors = trackConsole(page);
    // The page comes in with a movement of its own: measured once it stands.
    await expect.poll(async () => {
      const { x, y, width, height } = (await page.locator(".maplibregl-canvas").boundingBox())!;
      return [x, y, width, height];
    }).toEqual([0, 0, frame.width, frame.height]);
    await expect(page.getByRole("link", { name: "Back to Maps" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Boreholes along the lower river" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Published" })).toBeVisible();
    // The app's own header and side menu are not there.
    await expect(page.getByRole("link", { name: "Dezfil" })).toBeHidden();
    await expect(page.getByTestId("timeline")).toBeVisible();
    const parts = await partsOf(page);
    expect(parts.length).toBeGreaterThan(13);
    expect.soft(covering(parts)).toEqual([]);
    expect.soft(offScreen(parts, frame)).toEqual([]);
    const small = parts.filter((p) => p.group === "button" && Math.min(p.right - p.left, p.bottom - p.top) < 44);
    expect(small, "buttons under a finger's size").toEqual([]);
    expect(await tooSmall(page, "[data-testid=timeline]"), "the time strip under a finger's size").toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(frame.width);
    expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
  });
}

test("a finger anywhere on the button that hides the timeline hides it", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.full.mapId);
  const hide = page.getByRole("button", { name: "Hide timeline" });
  await expect(hide).toBeVisible();
  // The strip comes in with the page: measured once it stands.
  let last = "";
  await expect.poll(async () => { const now = JSON.stringify(await hide.boundingBox()), same = now === last; last = now; return same; }, { intervals: [400] }).toBe(true);
  const { x, y, width, height } = (await hide.boundingBox())!;
  // A tap goes to what the browser takes it for, which is not always what lies
  // under its point: heard here, and kept from doing anything.
  await page.evaluate(() => {
    for (const type of ["pointerdown", "pointerup", "click"]) window.addEventListener(type, (e) => {
      if (!e.isTrusted || document.body.dataset.tapped === undefined) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (type === "click") document.body.dataset.tapped = (e.target as Element).closest("button, [role=slider]")?.getAttribute("aria-label") ?? "nothing";
    }, true);
    document.body.dataset.tapped = "";
  });
  const elsewhere: string[] = [];
  // The 44 pixels each way, a pixel in from their edges. At the foot's left end
  // the window's own band, which begins there, takes the last two or three.
  for (const dx of [-19, -15, 0, 15, 23]) for (const dy of [-27, -15, 0, 11, dx < 0 ? 13 : 15]) {
    await page.evaluate(() => { document.body.dataset.tapped = ""; });
    await page.touchscreen.tap(x + width / 2 + dx, y + height / 2 + dy);
    const on = await page.locator("body").getAttribute("data-tapped");
    if (on !== "Hide timeline") elsewhere.push(`${dx} ${dy}: ${on}`);
  }
  expect(elsewhere).toEqual([]);
  await page.evaluate(() => { delete document.body.dataset.tapped; });
  await page.touchscreen.tap(x + width / 2 - 15, y + height / 2);
  await expect(page.getByTestId("timeline")).toHaveCount(0);
  // It is on the map again for the cases after this one.
  await page.getByRole("button", { name: /^Undo/ }).tap();
  await expect(page.getByTestId("timeline")).toBeVisible();
});

test("a tab brings the card up under the map, and the open tab puts it away", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.legend.mapId);
  expect(await heightOf(page)).toBe(69);
  await tab(page, "Layers").tap();
  await expect.poll(() => heightOf(page)).toBe(388);
  await expect(page.getByText("Adding a layer, editing its SQL, drawing, search and export need a wider window.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add layer" })).toHaveCount(0);
  // The credit rides on the card.
  const credit = (await page.locator("[data-map-credit]").boundingBox())!;
  expect(credit.y + credit.height).toBeLessThanOrEqual(844 - 8 - 388);

  await tab(page, "Legend").tap();
  expect(await heightOf(page)).toBe(388);
  await expect(page.getByPlaceholder("Estates")).toBeVisible();
  await tab(page, "Legend").tap();
  await expect.poll(() => heightOf(page)).toBe(69);
});

for (const [where, viewport, extra] of [["on a phone", UPRIGHT, {}], ["in a wide window", { width: 1280, height: 420 }, DESK]] as const) {
  test(`${where} a tab opens at its top, and the same one keeps its place`, async ({ browser, baseURL }) => {
    const page = await builder(browser, baseURL!, viewport, maps.full.mapId, extra);
    const panel = page.getByRole("tabpanel");
    const show = async (name: string) => {
      await tab(page, name).click();
      await expect(panel).toHaveAccessibleName(name);
      if (viewport === UPRIGHT) await expect.poll(() => heightOf(page)).toBe(388);
    };
    const place = () => panel.evaluate((el) => el.scrollTop);
    const scrollTo = async (top: number) => {
      await panel.evaluate((el, y) => el.scrollTo(0, y), top);
      expect(await place()).toBe(top);
    };
    // Both are longer than the panel, so either could stand anywhere.
    await show("Layers");
    await page.locator(`[data-layer-select="${maps.full.layerId}"]`).click();
    await expect(panel.getByRole("slider").first()).toBeVisible();
    await scrollTo(60);
    await show("Basemap");
    expect(await place()).toBe(0);
    await scrollTo(90);
    if (viewport === UPRIGHT) {
      await tab(page, "Basemap").click();
      await expect.poll(() => heightOf(page)).toBe(69);
    }
    await show("Basemap");
    expect(await place()).toBe(90);
  });
}

test("a layer is hidden and styled from the card, with a finger's sizes", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.legend.mapId);
  await tab(page, "Layers").tap();
  await expect.poll(() => heightOf(page)).toBe(388);
  for (const name of ["Zoom to layer", "Hide layer", "Layer menu"]) {
    const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
    expect([box.width >= 40, box.height >= 44], name).toEqual([true, true]);
  }
  await expect(page.getByRole("button", { name: /^Reorder / })).toBeHidden();
  // Nothing to redo yet: the button is whole all the same, over whatever map.
  await expect(page.getByRole("button", { name: "Nothing to redo" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Nothing to redo" })).toHaveCSS("opacity", "1");
  const hidden = layerSaveArrived(page);
  await page.getByRole("button", { name: "Hide layer" }).tap();
  await hidden;
  expect((await readLayer<{ visible: boolean }>(page, maps.legend.layerId)).visible).toBe(false);
  await page.getByRole("button", { name: /^Undo/ }).tap();
  await expect.poll(async () => (await readLayer<{ visible: boolean }>(page, maps.legend.layerId)).visible).toBe(true);

  await page.getByRole("button", { name: "Layer menu" }).tap();
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Edit source" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Export data" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.locator(`[data-layer-select="${maps.legend.layerId}"]`).tap();
  const size = page.getByRole("slider").first();
  await expect(size).toBeVisible();
  expect((await size.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("the card follows a finger on its handle, and no touch that starts on the map", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.legend.mapId);
  const finger = await Finger.on(page);
  const box = (await handle(page).boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await finger.down(from.x, from.y);
  await finger.move(from.x, from.y - 40);
  await finger.move(from.x, from.y - 180);
  await expect.poll(() => heightOf(page), "under the finger").toBe(69 + 180);
  await finger.up(200);
  await expect.poll(() => heightOf(page), "the nearest stop").toBe(388);
  // A quick pull goes on to the next.
  const middle = { x: from.x, y: from.y - (388 - 69) };
  await finger.pull(middle, { x: middle.x, y: middle.y - 90 });
  await expect.poll(() => heightOf(page)).toBe(770);
  await handle(page).tap();
  await expect.poll(() => heightOf(page)).toBe(69);
  await finger.pull({ x: 195, y: 420 }, { x: 195, y: 240 });
  expect(await heightOf(page)).toBe(69);
});

test("Tools and the assistant come up in the card and leave it as it was", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.legend.mapId);
  await page.getByRole("button", { name: "Tools", exact: true }).tap();
  await expect.poll(() => heightOf(page)).toBe(388);
  await expect(page.getByRole("heading", { name: "Tools" })).toBeVisible();
  await expect(tab(page, "Layers")).toBeHidden();
  const sheet = (await card(page).boundingBox())!;
  const tools = (await page.locator("[data-recipe-drawer]").boundingBox())!;
  expect([tools.x, tools.width, tools.y - sheet.y, tools.y + tools.height]).toEqual([sheet.x, sheet.width, 24, sheet.y + sheet.height]);
  // The other helper takes its place, at the same height.
  await page.getByRole("button", { name: "Open assistant" }).tap();
  await expect(page.getByRole("heading", { name: "Assistant" })).toBeVisible();
  await expect(page.locator("[data-recipe-drawer]")).toBeHidden();
  expect(await heightOf(page)).toBe(388);
  await page.locator("[data-assistant-pane]").getByRole("button", { name: "Close assistant" }).tap();
  await expect.poll(() => heightOf(page)).toBe(69);
  await expect(tab(page, "Layers")).toBeVisible();
});

test("the map opens on the ground its author framed, and looking around does not move that view", async ({ browser, baseURL }) => {
  await frame(browser, baseURL!, maps.bare.mapId, { lng: 80.8, lat: 7.8, zoom: 9, pitch: 0, bearing: 0 });
  const page = await builder(browser, baseURL!, UPRIGHT, maps.bare.mapId);
  const writes: string[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH") writes.push(r.postData() ?? ""); });
  const finger = await Finger.on(page);
  await finger.pull({ x: 195, y: 420 }, { x: 120, y: 300 });
  await page.getByRole("button", { name: "Zoom in" }).tap();
  await page.waitForTimeout(1500);
  expect(writes).toEqual([]);
  expect(await viewOf(page, maps.bare.mapId)).toMatchObject({ lng: 80.8, lat: 7.8, zoom: 9 });
});

test("a window that grows wide gets the map's view back, and only what is framed there is saved", async ({ browser, baseURL }) => {
  const NARROW: Frame = { width: 700, height: 800 };
  const WIDE: Frame = { width: 1280, height: 800 };
  await frame(browser, baseURL!, maps.bare.mapId, { lng: 80.8, lat: 7.8, zoom: 9, pitch: 0, bearing: 0 });
  const page = await builder(browser, baseURL!, NARROW, maps.bare.mapId, DESK);
  const saved = viewsSaved(page);
  await expect.poll(async () => (await cameraOf(page)).zoom, "zoomed out for the narrow window").toBeLessThan(8.7);
  const stands = async (why: string) => {
    await expect.poll(async () => {
      const { lng, lat, zoom } = await cameraOf(page);
      return [lng.toFixed(5), lat.toFixed(5), zoom.toFixed(5)];
    }, why).toEqual(["80.80000", "7.80000", "9.00000"]);
    // The panel's edge arrives with a glide, and the canvas with its size.
    await page.waitForTimeout(1500);
    expect(saved, why).toEqual([]);
  };
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 });
    await page.mouse.move(...to, { steps: 4 });
    await page.waitForTimeout(200);
    await page.mouse.up();
  };

  // Opened narrow, and widened as it is.
  await page.setViewportSize(WIDE);
  await expect(page.getByRole("button", { name: "Add layer" })).toBeVisible();
  await stands("opened narrow, then widened");
  // Looked around while narrow, and widened again.
  await page.setViewportSize(NARROW);
  await expect(handle(page)).toBeVisible();
  await drag([340, 420], [180, 260]);
  await expect.poll(async () => Math.abs((await cameraOf(page)).lng - 80.8)).toBeGreaterThan(0.01);
  await page.setViewportSize(WIDE);
  await stands("moved while narrow, then widened");
  expect(await viewOf(page, maps.bare.mapId)).toMatchObject({ lng: 80.8, lat: 7.8, zoom: 9 });
  // Moved in the wide window: that is the map's view now, saved once.
  await drag([900, 420], [760, 330]);
  await expect.poll(() => saved.length).toBe(1);
  await page.waitForTimeout(1000);
  expect(saved.length).toBe(1);
  const now = await viewOf(page, maps.bare.mapId);
  expect(now.lng).toBeGreaterThan(80.81);
  expect(now.zoom).toBeCloseTo(9, 5);
});

test("a map with no view of its own is framed to its data when a narrow window grows wide", async ({ browser, baseURL }) => {
  const { context, page: desk } = await phone(browser, baseURL!, { width: 1280, height: 800 }, { ...signedIn(baseURL!), ...DESK });
  open.push(context);
  await desk.goto("/maps");
  // Made through the API and opened by nobody yet: it has the starting view.
  const mapId = await createMap(desk, "Wells nobody has framed");
  const { sql } = await readLayer<{ sql: string }>(desk, maps.bare.layerId);
  await addLayer(desk, mapId, "Wells", sql);
  const start = await viewOf(desk, mapId);

  const page = await builder(browser, baseURL!, { width: 700, height: 800 }, mapId, DESK);
  const saved = viewsSaved(page);
  await expect.poll(async () => (await cameraOf(page)).zoom, "framed in the narrow window").toBeGreaterThan(6);
  await page.waitForTimeout(1500);
  expect(saved).toEqual([]);
  expect(await viewOf(page, mapId)).toEqual(start);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => (await viewOf(page, mapId)).zoom, "framed again, and kept as when it opens wide").toBeGreaterThan(6);
  const [now, camera] = [await viewOf(page, mapId), await cameraOf(page)];
  for (const side of ["lng", "lat", "zoom"] as const) expect(now[side], side).toBeCloseTo(camera[side], 5);
  expect([Math.abs(now.lng - 80.8) < 0.1, Math.abs(now.lat - 7.85) < 0.1]).toEqual([true, true]);
});

test("a low window with a mouse in it keeps the panel beside the map", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, { width: 956, height: 440 }, maps.legend.mapId, DESK);
  await expect(page.getByRole("button", { name: "Add layer" })).toBeVisible();
  expect(await stopOf(page)).toBeNull();
  await expect(page.getByRole("link", { name: "Dezfil" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Draw" })).toBeVisible();
});

test("a widget's row is not pulled out of its place by the finger that scrolls the list", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.full.mapId);
  await tab(page, "Widgets").tap();
  await expect.poll(() => heightOf(page)).toBe(388);
  const list = page.locator("[data-widgets-tab] strong");
  const names = await list.allTextContents();
  expect(names.length).toBe(4);
  const writes: string[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH") writes.push(r.postData() ?? ""); });
  const from = (await list.nth(1).boundingBox())!;
  const finger = await Finger.on(page);
  // Held longer than a drag needs to begin, then pulled over its neighbour.
  await finger.down(from.x + 10, from.y + 6);
  await finger.move(from.x + 10, from.y + 7, 400);
  for (let i = 1; i <= 6; i++) await finger.move(from.x + 10, from.y + 7 - i * 15, 40);
  await finger.up(300);
  await page.waitForTimeout(800);
  expect(await list.allTextContents()).toEqual(names);
  expect(writes).toEqual([]);
});

test("the card comes up for a field the keyboard goes to in the tools", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.legend.mapId);
  await page.getByRole("button", { name: "Tools", exact: true }).tap();
  await expect.poll(() => heightOf(page)).toBe(388);
  for (const height of [770, 69]) {
    await handle(page).tap();
    await expect.poll(() => heightOf(page)).toBe(height);
  }
  await page.locator("[data-recipe-drawer] input").first().focus();
  await expect.poll(() => heightOf(page)).toBe(388);
});

test("a tapped feature's pop-up stays between the buttons, and Publish fits the screen", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, UPRIGHT, maps.legend.mapId);
  await page.getByRole("button", { name: "Published" }).tap();
  const panel = (await page.locator("#publish-popover").boundingBox())!;
  expect([panel.x >= 0, panel.x + panel.width <= 390, panel.y + panel.height <= 844]).toEqual([true, true, true]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#publish-popover")).toHaveCount(0);

  await page.getByRole("button", { name: "Fit to data" }).tap();
  await page.waitForTimeout(1500);
  // The map's middle is the middle of its open part, from the top row to the
  // card. Of the dots a finger can reach, the one nearest to the buttons.
  const parts = await partsOf(page);
  const dots = (await onScreen(page, Array.from({ length: 80 }, (_, row) => pointOf(row)), { width: 390, height: 60 + 844 - 85 }))
    .filter(({ x, y }) => parts.every((p) => x < p.left - 9 || x > p.right + 9 || y < p.top - 9 || y > p.bottom + 9));
  const [dot] = [...dots].sort((a, b) => b.x - a.x);
  await page.touchscreen.tap(dot.x, dot.y);
  const close = page.getByRole("button", { name: "Close pop-up" });
  await expect(close).toBeVisible();
  const reach = (await close.boundingBox())!;
  expect(Math.min(reach.width, reach.height)).toBeGreaterThanOrEqual(44);
  const box = (await close.locator("..").boundingBox())!;
  const popup: Part = { name: "pop-up", group: "pop-up", left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height };
  expect(offScreen([popup], UPRIGHT)).toEqual([]);
  expect(covering([popup, ...parts])).toEqual([]);
});

test("on its side the card stands at the right; a wide window has the panel beside the map", async ({ browser, baseURL }) => {
  const page = await builder(browser, baseURL!, SIDE, maps.full.mapId);
  await tab(page, "Widgets").tap();
  await expect.poll(async () => { const b = (await card(page).boundingBox())!; return [b.x, b.y, b.width, b.height]; }).toEqual([496, 8, 340, 374]);
  const parts = (await partsOf(page)).filter((p) => p.group !== "card");
  expect(Math.max(...parts.map((p) => p.right))).toBeLessThanOrEqual(496 - 8);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(handle(page)).toHaveCount(0);
  expect(await stopOf(page)).toBeNull();
  await expect(page.getByRole("link", { name: "Dezfil" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fullscreen map" })).toBeVisible();
  // The tab the phone was on is the tab the panel shows.
  await expect(tab(page, "Widgets")).toHaveAttribute("aria-selected", "true");
});
