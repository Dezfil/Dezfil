// While published maps are paused the app says so where a map says that it is
// published: a mark in the header with what it means behind it, the state on
// every card, and the map's own Publish button and panel. Nothing leads to a
// page that opens for nobody. On a phone and in a wide window.
//
// Run against a fresh scratch instance started with
// DEZFIL_PAUSE_PUBLIC_ACCESS=1, and with the same variable here.
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { createMap, publishMap, trackConsole } from "./support";
import { isAllowedConsoleError } from "./console-allowlist";

test.skip(!process.env.DEZFIL_PAUSE_PUBLIC_ACCESS, "needs an instance started with DEZFIL_PAUSE_PUBLIC_ACCESS=1");

const PUBLISHED = "Tea estates of the hill country";
const DRAFT = "Notes for the next season";
const FRAMES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 360, height: 640 }];

let mapId = "";
let token = "";
const open: BrowserContext[] = [];

test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL!).origin } });
  const page = await context.newPage();
  await page.goto("/maps");
  await createMap(page, DRAFT);
  // The newest is the one that Home shows with its state.
  mapId = await createMap(page, PUBLISHED);
  token = await publishMap(page, mapId);
  await context.close();
});

test.afterEach(async () => {
  for (const context of open.splice(0)) await context.close();
});

const mark = (page: Page) => page.getByRole("button", { name: "Published maps are paused", exact: true });
const card = (page: Page, name: string) => page.locator("article").filter({ hasText: name });

for (const frame of FRAMES) {
  const phone = frame.width < 600;
  const at = `at ${frame.width} × ${frame.height}`;

  test(`${at} Home and Maps carry the mark, and a published map's card says Paused`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: frame, isMobile: phone, hasTouch: phone, storageState: ".claude/browser-auth.json" });
    open.push(context);
    const page = await context.newPage();
    const errors = trackConsole(page);
    for (const path of ["/", "/maps"]) {
      await page.goto(path);
      await expect(mark(page), path).toBeVisible();
      await expect(card(page, PUBLISHED), path).toContainText("Paused");
      if (path === "/maps") await expect(card(page, DRAFT)).toContainText("Draft");
      await expect(page.locator('a[href^="/v/"]'), `${path}: no way to a closed page`).toHaveCount(0);

      // The mark and every other button of the header stand apart, on the screen.
      const boxes = await page.locator("header button:visible, header a:visible").evaluateAll((found) => found.map((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { name: el.getAttribute("aria-label") ?? el.textContent ?? "", left, top, right, bottom };
      }));
      const own = (await mark(page).boundingBox())!;
      expect(own.x).toBeGreaterThanOrEqual(0);
      expect(own.x + own.width).toBeLessThanOrEqual(frame.width);
      const under = boxes.filter((box) => box.name !== "Published maps are paused"
        && Math.min(box.right, own.x + own.width) - Math.max(box.left, own.x) > 1 && Math.min(box.bottom, own.y + own.height) - Math.max(box.top, own.y) > 1);
      expect(under.map((box) => box.name), `${path}: the mark covers nothing`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path}: nothing is wider than the screen`).toBeLessThanOrEqual(frame.width);

      // What it means and where to go from it, whole on the screen.
      await mark(page).click();
      const note = page.locator("#pause-note");
      await expect(note).toBeVisible();
      await expect(note).toContainText("Visitors see “Map unavailable” until");
      await expect(note.getByRole("link")).toHaveAttribute("href", /^https?:\/\//);
      const box = (await note.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(frame.width);
      expect(box.y).toBeGreaterThanOrEqual(own.y + own.height);
      expect(box.y + box.height).toBeLessThanOrEqual(frame.height);
      await page.keyboard.press("Escape");
      await expect(note).toHaveCount(0);
      await expect(mark(page)).toBeFocused();
    }
    expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
  });

  test(`${at} the map's own page says it on its Publish button and in the panel`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: frame, isMobile: phone, hasTouch: phone, storageState: ".claude/browser-auth.json" });
    open.push(context);
    const page = await context.newPage();
    await page.goto(`/maps/${mapId}`);
    await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 60_000 });
    await expect(mark(page), "the button is the mark here").toHaveCount(0);
    const trigger = page.getByRole("button", { name: "Paused", exact: true });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const panel = page.locator("#publish-popover");
    await expect(panel).toContainText("Visitors see “Map unavailable” until");
    await expect(panel.locator('a[href^="/v/"]')).toHaveCount(0);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(frame.width);
    expect(box.y + box.height).toBeLessThanOrEqual(frame.height);
  });
}

test("the published page is closed to a visitor, as the app says", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  open.push(context);
  const page = await context.newPage();
  const answer = await page.goto(`/v/${token}`);
  expect(answer!.status()).toBe(503);
  await expect(page.getByText("Map unavailable").first()).toBeVisible();
});
