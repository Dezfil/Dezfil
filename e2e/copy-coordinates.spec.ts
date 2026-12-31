// The coordinates of a place: a right-click on the map, or a long press on a
// touch screen, offers to copy those of exactly that spot. The builder writes
// longitude first, as its status bar does, a published page latitude first,
// and a page that keeps its coordinates to itself offers nothing.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, patchMap, publishMap, routeHouse, seedCsv } from "./support";

const run = Date.now().toString(36);
const VIEW = { lng: 13.4, lat: 52.5, zoom: 10, pitch: 0, bearing: 0 };
const world = 512 * 2 ** VIEW.zoom;
/** The ground so many pixels right of the view's middle and above it. */
const ground = (right: number, up: number) => {
  const y = Math.asinh(Math.tan((VIEW.lat * Math.PI) / 180)) + (up * 2 * Math.PI) / world;
  return { lng: VIEW.lng + (right * 360) / world, lat: (Math.atan(Math.sinh(y)) * 180) / Math.PI };
};
const numbers = (text: string) => text.split(", ").map(Number);
const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const row = (page: Page) => page.getByRole("menuitem", { name: "Copy coordinates" });

let map = "";
let token = "";
test.beforeEach(async ({ context, page }) => {
  await routeHouse(context, { basemapStyleStub: true });
  if (map) return;
  await page.goto("/maps");
  await seedCsv(page, `places_${run}`, "name,lon,lat\nhere,13.4,52.5");
  map = await createMap(page, `places ${run}`);
  await addLayer(page, map, "Places", `SELECT *, ST_Point(lon, lat) AS geometry FROM "places_${run}"`);
  await patchMap(page, map, { viewport: VIEW });
  token = await publishMap(page, map);
});

test("a right-click in the builder offers the place's coordinates, longitude first", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/maps/${map}`);
  // The stage comes in with a movement of its own.
  let last = "";
  const place = async () => JSON.stringify(await page.locator("[data-drag-canvas]").boundingBox());
  await expect.poll(async () => { const now = await place(), same = now === last; last = now; return same; }, { intervals: [400] }).toBe(true);
  const stage = JSON.parse(last) as { x: number; y: number; width: number; height: number };
  const middle = [stage.x + stage.width / 2, stage.y + stage.height / 2];
  await expect(async () => {
    await page.mouse.click(middle[0] + 100, middle[1] - 80, { button: "right" });
    await expect(row(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  // The pointer goes on to the menu. What is copied is the place it was asked at.
  await row(page).click();
  await expect(page.getByRole("menu", { name: "This place" })).toContainText("Copied");
  const spot = ground(100, 80);
  const [lng, lat] = numbers(await copied(page));
  expect([Math.abs(lng - spot.lng) < 0.0002, Math.abs(lat - spot.lat) < 0.0002]).toEqual([true, true]);
  // Nothing was clicked: no card, and the menu leaves by itself.
  await expect(page.getByRole("menu", { name: "This place" })).toHaveCount(0);

  await page.mouse.click(middle[0], middle[1], { button: "right" });
  await expect(row(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page)).toHaveCount(0);
  // The map moves away from under it.
  await page.mouse.click(middle[0], middle[1], { button: "right" });
  await expect(row(page)).toBeVisible();
  await page.mouse.move(middle[0], middle[1] + 90);
  await page.mouse.wheel(0, 200);
  await expect(row(page)).toHaveCount(0);
});

test("a right-click offers them too while a shape is drawn, and leaves the drawing as it is", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`/maps/${map}`);
  const pencil = page.getByRole("button", { name: "Draw", exact: true });
  await expect(pencil).toBeEnabled({ timeout: 20_000 });
  await pencil.click();
  await page.getByRole("toolbar", { name: "Draw tools" }).getByRole("button", { name: "Draw a polygon" }).click();
  const over = page.locator("svg[data-armed]");
  await expect(over).toBeVisible();
  await page.waitForTimeout(800);
  const stage = (await over.boundingBox())!;
  const at = (right: number, down: number) => [stage.x + stage.width / 2 + right, stage.y + stage.height / 2 + down] as const;
  const placed = over.locator("circle");
  await page.mouse.click(...at(-80, -60));
  await page.mouse.click(...at(40, -60));
  await expect(placed).toHaveCount(2);

  await page.mouse.click(...at(100, 80), { button: "right" });
  await expect(row(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row(page)).toHaveCount(0);
  await expect(placed).toHaveCount(2);
  // A press elsewhere closes the menu and places no corner.
  await page.mouse.click(...at(100, 80), { button: "right" });
  await expect(row(page)).toBeVisible();
  await page.mouse.click(...at(-100, 90));
  await expect(row(page)).toHaveCount(0);
  await expect(placed).toHaveCount(2);

  await page.mouse.click(...at(100, 80), { button: "right" });
  await row(page).click();
  await expect(page.getByRole("menu", { name: "This place" })).toContainText("Copied");
  const spot = ground(100, -80);
  const [lng, lat] = numbers(await copied(page));
  expect([Math.abs(lng - spot.lng) < 0.0002, Math.abs(lat - spot.lat) < 0.0002]).toEqual([true, true]);
  await expect(page.getByRole("menu", { name: "This place" })).toHaveCount(0);
  // And the next press draws again.
  await page.mouse.click(...at(-20, 60));
  await expect(placed).toHaveCount(3);
});

test("a long press on a published page offers them, latitude first", async ({ browser, baseURL }) => {
  const phone = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ["clipboard-read", "clipboard-write"] });
  await routeHouse(phone, { basemapStyleStub: true });
  const page = await phone.newPage();
  await page.goto(`/v/${token}`);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  const cdp = await phone.newCDPSession(page);
  const finger = (type: "touchStart" | "touchEnd") => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 200, y: 330 }] });
  await expect(async () => {
    await finger("touchStart");
    await page.waitForTimeout(700);
    await finger("touchEnd");
    await expect(row(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  // The finger that leaves is no tap: the menu stays and no card opens.
  await page.waitForTimeout(500);
  await expect(row(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Close pop-up" })).toHaveCount(0);
  await row(page).tap();
  await expect(page.getByRole("menu", { name: "This place" })).toContainText("Copied");
  const [lat, lng] = numbers(await copied(page));
  expect([lat > 52 && lat < 53, lng > 13 && lng < 14]).toEqual([true, true]);
  await phone.close();
});

test("a long press offers them while a shape is drawn, also where the browser tells of none", async ({ browser, baseURL }) => {
  const tablet = await browser.newContext({ baseURL, viewport: { width: 1180, height: 820 }, hasTouch: true, permissions: ["clipboard-read", "clipboard-write"] });
  await routeHouse(tablet, { basemapStyleStub: true });
  const page = await tablet.newPage();
  // An iPhone's browser has no event for a long press.
  await page.addInitScript(() => window.addEventListener("contextmenu", (event) => { if (event.isTrusted) { event.preventDefault(); event.stopImmediatePropagation(); } }, true));
  await page.goto(`/maps/${map}`);
  const pencil = page.getByRole("button", { name: "Draw", exact: true });
  await expect(pencil).toBeEnabled({ timeout: 20_000 });
  await pencil.tap();
  const tool = (name: string) => page.getByRole("toolbar", { name: "Draw tools" }).getByRole("button", { name });
  await tool("Draw a polygon").tap();
  const over = page.locator("svg[data-armed]");
  await expect(over).toBeVisible();
  await page.waitForTimeout(800);
  const stage = (await over.boundingBox())!;
  const at = (right: number, down: number) => ({ x: stage.x + stage.width / 2 + right, y: stage.y + stage.height / 2 + down });
  const cdp = await tablet.newCDPSession(page);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd", place?: { x: number; y: number }) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: place ? [place] : [] });
  await page.touchscreen.tap(at(-80, -60).x, at(-80, -60).y);
  await expect(over.locator("circle")).toHaveCount(1);

  await finger("touchStart", at(100, 80));
  await expect(row(page)).toBeVisible({ timeout: 3000 });
  await finger("touchEnd");
  // The finger that leaves places no corner, and the menu stays.
  await page.waitForTimeout(500);
  await expect(row(page)).toBeVisible();
  await expect(over.locator("circle")).toHaveCount(1);
  await row(page).tap();
  await expect(page.getByRole("menu", { name: "This place" })).toContainText("Copied");
  const spot = ground(100, -80);
  const [lng, lat] = numbers(await copied(page));
  expect([Math.abs(lng - spot.lng) < 0.0002, Math.abs(lat - spot.lat) < 0.0002]).toEqual([true, true]);
  await expect(page.getByRole("menu", { name: "This place" })).toHaveCount(0);
  // A finger that moves on is drawing.
  await finger("touchStart", at(40, 80));
  await finger("touchMove", at(60, 80));
  await page.waitForTimeout(700);
  await expect(row(page)).toHaveCount(0);
  await finger("touchEnd");

  // With a tool that draws by dragging, the press that asked draws nothing.
  await tool("Draw a rectangle").tap();
  const drawn = over.locator("path");
  await finger("touchStart", at(-60, 60));
  await expect(row(page)).toBeVisible({ timeout: 3000 });
  await finger("touchMove", at(20, 120));
  await expect(drawn).toHaveCount(0);
  await finger("touchEnd");
  await page.waitForTimeout(500);
  await expect(drawn).toHaveCount(0);
  await expect(row(page)).toBeVisible();
  await tablet.close();
});

test("a page that shows no coordinates offers none", async ({ page }) => {
  for (const [path, offered] of [[`/v/${token}`, true], [`/v/${token}?embed=1`, false]] as const) {
    await page.goto(path);
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    await page.waitForTimeout(1500);
    await page.mouse.click(640, 300, { button: "right" });
    if (offered) await expect(row(page)).toBeVisible();
    else {
      await page.waitForTimeout(500);
      await expect(row(page)).toHaveCount(0);
    }
  }
});
