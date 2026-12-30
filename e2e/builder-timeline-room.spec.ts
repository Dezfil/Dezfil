// The docked timeline and what shares its stage in the builder on a computer:
// Fit frames the data above it, and in a low window the column of buttons ends
// above it too.
//
// Run against a fresh scratch instance.
import { test, expect, type Page } from "@playwright/test";
import { covering, phone, pointOf, publishFour, ROWS, type Part } from "./small-screen-support";

let mapId: string;
test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const { context, page } = await phone(browser, baseURL!, { width: 1280, height: 800 }, desk(baseURL!));
  mapId = (await publishFour(page, `t${Date.now().toString(36)}`)).full.mapId;
  await context.close();
});

const desk = (baseURL: string) => ({ storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });
const boxOf = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

test("Fit puts the lowest of the data above the timeline", async ({ browser, baseURL }) => {
  const { context, page } = await phone(browser, baseURL!, { width: 1280, height: 800 }, desk(baseURL!));
  await page.goto(`/maps/${mapId}`);
  await expect(page.getByTestId("timeline")).toBeVisible({ timeout: 60_000 });
  // The data is higher than it is wide, so its foot is what a fit ends on.
  await page.getByRole("button", { name: "Fit to data" }).click();
  await page.waitForTimeout(1500);
  const camera = JSON.parse((await page.locator("[data-map-camera]").getAttribute("data-map-camera"))!) as { lat: number; zoom: number };
  const stage = await boxOf(page, "[data-drag-canvas]");
  const world = 512 * 2 ** camera.zoom;
  const down = (lat: number) => (0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * world;
  // The view's middle is the middle of the stage, not of the window.
  const lowest = Math.max(...Array.from({ length: ROWS }, (_, row) => stage.y + stage.height / 2 + down(pointOf(row)[1]) - down(camera.lat)));
  const strip = await boxOf(page, "[data-testid=timeline]");
  // A dot is 6 pixels round its point.
  expect(lowest + 6).toBeLessThan(strip.y);
  // And no further than it has to.
  expect(lowest).toBeGreaterThan(strip.y - 40);
  await context.close();
});

for (const [width, height] of [[956, 440], [1280, 420], [1280, 560], [1280, 600], [1280, 616]] as const) {
  test(`at ${width} × ${height} no button of the map stands over the timeline`, async ({ browser, baseURL }) => {
    const { context, page } = await phone(browser, baseURL!, { width, height }, desk(baseURL!));
    await page.goto(`/maps/${mapId}`);
    await expect(page.getByTestId("timeline")).toBeVisible({ timeout: 60_000 });
    const parts = async (): Promise<Part[]> => {
      const out: Part[] = [];
      for (const [name, selector] of [["button", "[data-builder-buttons] button"], ["time strip", "[data-testid=timeline]"]]) {
        for (const each of await page.locator(selector).all()) {
          const box = (await each.boundingBox())!;
          out.push({ name: `${name} ${(await each.getAttribute("aria-label")) ?? ""}`.trim(), group: name, left: box.x, top: box.y, right: box.x + box.width, bottom: box.y + box.height });
        }
      }
      return out;
    };
    // The stage comes in with a movement of its own.
    let last = "";
    await expect.poll(async () => { const now = JSON.stringify(await parts()), same = now === last; last = now; return same; }, { intervals: [300] }).toBe(true);
    const now = await parts();
    // The eight buttons and the strip.
    expect(now.length).toBe(9);
    expect(covering(now)).toEqual([]);
    // Play is the timeline's own to press.
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    await context.close();
  });
}
