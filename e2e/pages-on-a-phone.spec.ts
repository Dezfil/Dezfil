// The pages that have a form of their own on a phone. SQL shows one of its
// three parts at a time, and what is typed, runs or is shown stays under every
// tab. Measured at the two widths phones have: nothing sticks out sideways,
// every control has a finger's height, and Run stays over the phone's keyboard.
//
// Run against a fresh scratch instance.
import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { phone, type Frame } from "./small-screen-support";
import { seedCsv, trackConsole } from "./support";
import { isAllowedConsoleError } from "./console-allowlist";

const FRAMES: Frame[] = [{ width: 390, height: 844 }, { width: 360, height: 640 }];
const tag = Date.now().toString(36);
const TABLE = `wells_${tag}`;
const LONG = `wells_along_the_lower_river_and_its_two_canals_in_every_season_${tag}`;

const open: BrowserContext[] = [];
const signedIn = (baseURL: string) => ({ storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin } });
async function person(browser: Browser, baseURL: string, frame: Frame, extra = {}): Promise<Page> {
  const { context, page } = await phone(browser, baseURL, frame, { ...signedIn(baseURL), ...extra });
  open.push(context);
  return page;
}
const DESK = { isMobile: false, hasTouch: false };

test.beforeAll(async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, { width: 1280, height: 800 }, DESK);
  await page.goto("/tables");
  const rows = Array.from({ length: 60 }, (_, i) => `Well ${i},${10 + i},${(79.8 + i * 0.03).toFixed(3)},${(6 + i * 0.06).toFixed(3)}`);
  await seedCsv(page, TABLE, `name,depth,lon,lat\n${rows.join("\n")}\n`);
  await seedCsv(page, LONG, `name,depth\n${rows.slice(0, 5).map((r) => r.split(",").slice(0, 2).join()).join("\n")}\n`);
});
test.afterEach(async () => { for (const context of open.splice(0)) await context.close(); });

/** What a finger misses, and what stands over the page's sides. The credit of
 * a map is a sentence with links in it, and is left to its own rule. */
async function faults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const wide = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > wide) out.push(`the page scrolls sideways to ${document.documentElement.scrollWidth}`);
    const name = (el: Element) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40)}"`;
    for (const el of document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary, [role=button], [role=tab], [role=menuitem]")) {
      const { visibility, opacity } = getComputedStyle(el);
      const box = (el.closest("label") ?? el).getBoundingClientRect();
      if (visibility === "hidden" || opacity === "0" || box.width < 1 || el.closest(".maplibregl-ctrl-attrib, nextjs-portal")) continue;
      if (box.height < 43.5) out.push(`${name(el)} is ${Math.round(box.height)} high`);
      const cut = (up: Element | null): boolean => !!up && (getComputedStyle(up).overflowX !== "visible" || cut(up.parentElement));
      if ((box.left < -0.5 || box.right > wide + 0.5) && !cut(el.parentElement)) out.push(`${name(el)} ends at ${Math.round(box.right)}`);
    }
    return out;
  });
}

const part = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}(,|$)`) }).first();
const panel = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
async function type(page: Page, sql: string): Promise<void> {
  await page.locator(".cm-content").click();
  await page.keyboard.insertText(sql);
}
async function sql(browser: Browser, baseURL: string, frame: Frame, address = "/sql"): Promise<Page> {
  const page = await person(browser, baseURL, frame);
  await page.goto(address);
  await expect(page.locator(".cm-content")).toBeAttached({ timeout: 60_000 });
  return page;
}

test.describe("SQL on a phone", () => {
  for (const frame of FRAMES) {
    test(`has a finger's size in every part at ${frame.width}`, async ({ browser, baseURL }) => {
      const page = await sql(browser, baseURL!, frame);
      const errors = trackConsole(page);
      await expect(page.locator("header")).toBeHidden();
      await type(page, `SELECT * FROM ${TABLE}`);
      expect(await faults(page), "Query").toEqual([]);
      await page.getByRole("button", { name: "Run query" }).tap();
      await expect(part(page, "Results")).toHaveAccessibleName("Results, 60 rows");
      expect(await faults(page), "Results").toEqual([]);
      await page.getByRole("button", { name: "Save as dataset" }).tap();
      expect(await faults(page), "Save as dataset").toEqual([]);
      await page.keyboard.press("Escape");
      await part(page, "Sources").tap();
      expect(await faults(page), "Sources").toEqual([]);
      await page.getByRole("tab", { name: "History" }).tap();
      expect(await faults(page), "History").toEqual([]);
      await page.locator('[id="sql-pane-tab-tables"]').tap();
      await page.locator(`[data-name="${LONG}"]`).tap();
      await expect(panel(page, "results")).toContainText("Preview");
      expect(await faults(page), "a table").toEqual([]);
      expect(errors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
    });
  }

  test("keeps the text, a running query and its result under every tab and as it is turned", async ({ browser, baseURL }) => {
    const page = await sql(browser, baseURL!, FRAMES[0]);
    let release = () => {};
    const held = new Promise<void>((go) => { release = go; });
    await page.route("**/api/query", async (route) => { await held; await route.continue(); });
    await type(page, `SELECT name FROM ${TABLE}`);
    await page.getByRole("button", { name: "Run query" }).tap();
    await expect(part(page, "Results")).toHaveAttribute("aria-selected", "true");
    await expect(panel(page, "results").getByRole("button", { name: "Cancel" })).toBeVisible();
    await part(page, "Sources").tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(part(page, "Sources")).toHaveAttribute("aria-selected", "true");
    await page.setViewportSize(FRAMES[0]);
    release();
    await expect(part(page, "Results")).toHaveAccessibleName("Results, 60 rows");
    await expect(part(page, "Sources")).toHaveAttribute("aria-selected", "true");
    await part(page, "Query").tap();
    await expect(page.locator(".cm-content")).toHaveText(`SELECT name FROM ${TABLE}`);
    // What was typed can still be taken back: it is the same editor.
    await page.locator(".cm-content").tap();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".cm-content")).not.toContainText(TABLE);
  });

  test("is moved through with the keys, and hides what is closed", async ({ browser, baseURL }) => {
    const page = await sql(browser, baseURL!, FRAMES[0]);
    await part(page, "Query").focus();
    await page.keyboard.press("ArrowRight");
    await expect(part(page, "Results")).toBeFocused();
    await expect(page.getByRole("tabpanel", { name: "Results" })).toBeVisible();
    await expect(page.getByRole("tabpanel", { name: "Query" })).toHaveCount(0);
    await page.keyboard.press("Home");
    await expect(part(page, "Sources")).toBeFocused();
    await expect(page.getByRole("searchbox", { name: "Search tables" })).toBeVisible();
  });

  test("goes back to where it was opened from, and has the same tab again after Back", async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, FRAMES[0]);
    await page.goto("/tables");
    await page.locator('a[href="/sql"]').first().tap();
    await expect(part(page, "Sources")).toBeVisible({ timeout: 60_000 });
    await part(page, "Sources").tap();
    await page.getByRole("link", { name: "Back", exact: true }).tap();
    await expect(page).toHaveURL(/\/tables$/);
    await page.goForward();
    await expect(part(page, "Sources")).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
    // Opened by its address, it has nothing to go back to but the workspace.
    const fresh = await sql(browser, baseURL!, FRAMES[0]);
    await fresh.getByRole("link", { name: "Back", exact: true }).tap();
    await expect(fresh).toHaveURL(new URL("/", baseURL).href);
  });

  test("keeps Run over the phone's keyboard", async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, FRAMES[0]);
    // No browser under test brings a keyboard up: the part that is seen is
    // told smaller, as a phone tells it.
    await page.addInitScript(() => {
      const seen = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1, width: innerWidth });
      Object.defineProperty(window, "visualViewport", { value: seen });
    });
    await page.goto("/sql");
    const run = page.getByRole("button", { name: "Run query" });
    await expect(run).toBeVisible({ timeout: 60_000 });
    for (const [height, offsetTop] of [[508, 0], [508, 60], [844, 0]]) {
      await page.evaluate(([height, offsetTop]) => { Object.assign(window.visualViewport!, { height, offsetTop }).dispatchEvent(new Event("resize")); }, [height, offsetTop]);
      const box = (await run.boundingBox())!;
      const top = (await page.locator("[data-phone-top]").boundingBox())!;
      expect(box.y + box.height, `${height} from ${offsetTop}`).toBeLessThanOrEqual(offsetTop + height);
      expect(top.y).toBeGreaterThanOrEqual(offsetTop);
    }
  });

  test("is the page it was in a wide window", async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, { width: 1280, height: 720 }, DESK);
    await page.goto("/sql");
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("header")).toBeVisible();
    await expect(page.locator("[data-phone-top]")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute("data-phone-page");
    for (const name of ["Resize the tables pane", "Resize the editor"]) await expect(page.getByRole("separator", { name })).toBeVisible();
  });
});
