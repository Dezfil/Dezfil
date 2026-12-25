import { test, expect, type Page } from "@playwright/test";
import { startFront, type Front, type Instead } from "./busy-front";
import { addLayer, createMap, routeHouse } from "./support";

/**
 * What a person sees while the server is busy, starting or gone. The app
 * stands behind a stand-in for a proxy, which gives such answers in its
 * place: they never come from the app itself.
 */

const runId = Date.now().toString(36);
const BUSY: Instead = { status: 503, retryAfter: 2 };
const KINDS: [string, Instead][] = [
  ["503", BUSY],
  ["429", { status: 429, retryAfter: 2, body: "Too many requests." }],
  ["a server that is gone", "gone"],
];
let front: Front;

test.beforeEach(async ({ context, baseURL }) => {
  front = await startFront(baseURL!);
  // The browser names the address it is at by itself.
  await context.setExtraHTTPHeaders({});
  await routeHouse(context, { basemapStyleStub: true });
});
test.afterEach(async () => { await front.close(); });

/** A new map with one layer, open in the builder. */
async function openMap(page: Page, name: string, sql = "SELECT ST_Point(13, 52) AS geometry") {
  await page.goto(`${front.url}/maps`);
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
  const map = await createMap(page, `${name} ${runId}`);
  const layer = await addLayer(page, map, "Berths", sql);
  await page.goto(`${front.url}/maps/${map}`);
  await expect(layerMenu(page)).toBeVisible();
  return { map, layer };
}
const layerMenu = (page: Page) => page.locator("li", { hasText: "Berths" }).getByRole("button", { name: "Layer menu", exact: true });
/** Whether the page was loaded anew since this was called. */
async function markDocument(page: Page) {
  await page.evaluate(() => { (window as unknown as { sameDocument: boolean }).sameDocument = true; });
  return () => page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument === true);
}
const lookAt = (page: Page) => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
const isSession = (asked: { path: string }) => asked.path === "/api/auth/session";

for (const [what, instead] of [...KINDS, ["a server that is slow to wake", "held"] as [string, Instead]]) {
  test(`a tab left open meets ${what}: it waits and comes back with everything in it`, async ({ page }) => {
    await openMap(page, "Left open");
    await layerMenu(page).click();
    await page.getByRole("menuitem", { name: "Edit source" }).click();
    const editor = page.getByRole("textbox", { name: "Layer SQL query" });
    const typed = "SELECT ST_Point(14, 53) AS geometry";
    await editor.fill(typed);
    await expect(editor).toBeFocused();
    const same = await markDocument(page);

    const from = front.seen.length;
    front.answer(() => instead);
    await lookAt(page);
    const line = page.getByText("Waiting for the server…", { exact: true });
    await expect(line).toBeVisible();
    // The line stands alone: nothing private shows before the server has named the account.
    await expect(editor).toBeHidden();
    await expect(page.getByRole("link", { name: "Dezfil" })).toBeHidden();
    await page.waitForTimeout(5_000);
    await expect(line).toBeVisible();
    // Three times in five seconds at the most, each later than the last. A
    // browser asks twice by itself where the connection is cut.
    expect(front.seen.slice(from).filter(isSession).length).toBeLessThanOrEqual(instead === "gone" ? 6 : 3);

    front.answer(null);
    await expect(editor).toBeVisible({ timeout: 20_000 });
    await expect(line).toHaveCount(0);
    await expect(editor).toHaveText(typed);
    await expect(editor).toBeFocused();
    expect(await same()).toBe(true);
  });
}

test("a tab opened while the session check is refused loads once and waits", async ({ page }) => {
  const loads = () => front.seen.filter((asked) => asked.path === "/maps").length;
  front.answer((asked) => (isSession(asked) ? BUSY : null));
  await page.goto(`${front.url}/maps`);
  await expect(page.getByText("Waiting for the server…", { exact: true })).toBeVisible();
  await page.waitForTimeout(5_000);
  expect(loads()).toBe(1);
  expect(front.seen.filter(isSession).length).toBeLessThanOrEqual(3);
  front.answer(null);
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible({ timeout: 20_000 });
  expect(loads()).toBe(1);
});
