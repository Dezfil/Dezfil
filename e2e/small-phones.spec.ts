// The smallest phones, and the side menu over a page. On a low screen the head
// of a list goes away as the list is pushed up, so that a card can be seen
// whole. The open side menu takes the first tap beside it for itself, closes
// at Escape whatever is picked for wide windows, and names every row.
//
// Run against a fresh scratch instance.
import { test, expect, type Page } from "@playwright/test";
import { browserApi } from "./edit-basis";
import { closePages, DESK, person, WIDE } from "./phone-page-support";
import type { Frame } from "./small-screen-support";
import { closeAll, invitePerson, runTag, type Person } from "./sharing-support";
import { seedCsv } from "./support";

const tag = runTag();
const LOW: Frame[] = [{ width: 360, height: 640 }, { width: 320, height: 568 }], TALL: Frame = { width: 390, height: 844 };
const LISTS = ["/maps", "/data", "/workflows", "/templates"];
let guest: Person | undefined;

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const page = await person(browser, baseURL!, WIDE, DESK);
  await page.goto("/tables");
  for (let i = 0; i < 4; i++) {
    await seedCsv(page, `wells_${i}_${tag}`, `name,lon,lat\nA,${80 + i},7\n`);
    for (const [path, name] of [["/api/maps", "Map"], ["/api/recipes", "Workflow"]]) expect((await browserApi(page, "POST", path, { name: `${name} ${i} ${tag}` })).status).toBe(201);
  }
  guest = await invitePerson(browser, page.request, baseURL!, "Friederikeelisabethhelene", tag);
  await closePages();
});
test.afterEach(closePages);
test.afterAll(() => closeAll([guest]));

const menu = (page: Page) => page.getByRole("navigation", { name: "Product navigation" });
const openMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Open the side menu" }).tap();
  await expect.poll(async () => (await menu(page).boundingBox())!.width).toBe(210);
};
const isShut = (page: Page) => expect.poll(async () => (await menu(page).boundingBox())!.width).toBe(54);
/** The list's cards; the line for a screen reader after them is empty. */
const cards = (page: Page) => page.locator("main [data-list-shows=list] > * > *").filter({ visible: true });

for (const frame of LOW) {
  test(`a list has the whole screen as it is pushed up, at ${frame.width} by ${frame.height}`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, frame);
    for (const list of LISTS) {
      await page.goto(list);
      await expect(cards(page).nth(3), list).toBeAttached({ timeout: 60_000 });
      await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), list).toBeLessThanOrEqual(0);
      const tools = await page.context().newCDPSession(page);
      const from = { x: frame.width - 60, y: frame.height - 60 };
      await tools.send("Input.synthesizeScrollGesture", { ...from, yDistance: 160 - frame.height, gestureSourceType: "touch", speed: 3000 });
      await tools.send("Input.synthesizeScrollGesture", { ...from, yDistance: 160 - frame.height, gestureSourceType: "touch", speed: 3000 });
      await expect(page.getByRole("heading", { level: 1 }), list).not.toBeInViewport();
      // A card has room between the bar at the top and the foot.
      const card = await cards(page).nth(2).evaluate((el) => { el.scrollIntoView({ block: "center" }); const { top, bottom } = el.getBoundingClientRect(); return { top, bottom }; });
      expect(card.top, list).toBeGreaterThanOrEqual(58);
      expect(card.bottom, list).toBeLessThanOrEqual(frame.height);
      await page.keyboard.press("End");
      await expect(cards(page).last(), list).toBeInViewport({ ratio: 0.9 });
    }
  });

  test(`a person's card breaks a long SQL name at ${frame.width}`, async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, frame);
    await page.goto("/users");
    const line = page.locator("button[aria-expanded]").filter({ hasText: guest!.name });
    await line.tap({ timeout: 60_000 });
    const name = page.getByText(guest!.sqlName, { exact: true });
    const [end, card] = await name.evaluate((el) => {
      const range = document.createRange(); range.selectNodeContents(el);
      return [Math.max(...[...range.getClientRects()].map((r) => r.right)), el.closest("p")!.getBoundingClientRect().right];
    });
    expect(end).toBeLessThanOrEqual(card + 0.5);
  });
}

test("a list on a phone with room for it keeps its head", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, TALL);
  for (const list of LISTS) {
    await page.goto(list);
    await expect(cards(page).nth(3), list).toBeAttached({ timeout: 60_000 });
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), list).toBeLessThanOrEqual(0);
    await cards(page).last().scrollIntoViewIfNeeded();
    await expect(page.getByRole("heading", { level: 1 }), list).toBeInViewport();
  }
});

test("the first tap beside the open side menu closes it, and does nothing else", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, TALL);
  const made: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET") made.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  await page.goto("/maps");
  const add = page.getByRole("button", { name: "New map" }).filter({ visible: true }).first();
  const box = (await add.boundingBox({ timeout: 60_000 }))!;
  const card = (await cards(page).nth(1).boundingBox())!;
  for (const at of [{ x: box.x + box.width - 12, y: box.y + box.height / 2 }, { x: 370, y: Math.min(card.y + 40, 800) }]) {
    expect(at.x).toBeGreaterThan(230);
    await openMenu(page);
    await page.touchscreen.tap(at.x, at.y);
    await isShut(page);
    await page.waitForTimeout(400);
    expect([new URL(page.url()).pathname, made]).toEqual(["/maps", []]);
  }
  // The next one is the page's again.
  await page.touchscreen.tap(box.x + box.width - 12, box.y + box.height / 2);
  await expect.poll(() => made).toContain("POST /api/maps");
});

test("Escape closes the side menu of a narrow window with every pick, and its last row says Sign out", async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, TALL);
  await page.goto("/projects");
  for (const pick of [null, "open", "icons"]) {
    await page.evaluate((pick) => { if (pick) document.documentElement.setAttribute("data-look-rail", pick); else document.documentElement.removeAttribute("data-look-rail"); }, pick);
    const button = menu(page).getByRole("button", { name: /side menu$/ });
    await button.focus();
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await menu(page).boundingBox())!.width, pick ?? "hover").toBe(210);
    const out = menu(page).getByRole("button", { name: "Sign out" }), word = out.getByText("Sign out", { exact: true });
    await expect(word, pick ?? "hover").toBeVisible();
    const [name, sign] = [(await word.boundingBox())!, (await out.locator("svg").boundingBox())!];
    expect(name.x).toBeGreaterThan(sign.x + sign.width);
    expect(name.x + name.width).toBeLessThan(12 + 210);
    await page.keyboard.press("Escape");
    await isShut(page);
    await expect(word).toBeHidden();
    await expect(button).toBeFocused();
    // The focus alone opens nothing here, on the button or on a row.
    await page.keyboard.press("Tab");
    await page.waitForTimeout(500);
    await isShut(page);
  }
});
