// SQL on a phone shows one of its three parts at a time, and what is typed,
// runs or is shown stays under every tab. Measured at the two widths phones
// have: nothing sticks out sideways, every control has a finger's height, and
// Run stays over the phone's keyboard.
//
// Run against a fresh scratch instance.
import { test, expect, type Browser, type Page } from "@playwright/test";
import { closePages, DESK, faults, FRAMES, person, underFinger, WIDE } from "./phone-page-support";
import type { Frame } from "./small-screen-support";
import { seedCsv, trackConsole } from "./support";
import { isAllowedConsoleError } from "./console-allowlist";

const tag = Date.now().toString(36);
const TABLE = `wells_${tag}`;
const LONG = `wells_along_the_lower_river_and_its_two_canals_in_every_season_${tag}`;

test.beforeAll(async ({ browser, baseURL }) => {
  const page = await person(browser, baseURL!, WIDE, DESK);
  await page.goto("/tables");
  const rows = Array.from({ length: 60 }, (_, i) => `Well ${i},${10 + i},${(79.8 + i * 0.03).toFixed(3)},${(6 + i * 0.06).toFixed(3)}`);
  await seedCsv(page, TABLE, `name,depth,lon,lat\n${rows.join("\n")}\n`);
  await seedCsv(page, LONG, `name,depth\n${rows.slice(0, 5).map((r) => r.split(",").slice(0, 2).join()).join("\n")}\n`);
});
test.afterEach(closePages);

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
  });

  test("gives a typed query back that another one took the place of", async ({ browser, baseURL }) => {
    const page = await sql(browser, baseURL!, FRAMES[1]);
    const text = page.locator(".cm-content"), typed = `SELECT depth FROM ${TABLE}`;
    const undo = (name: string) => panel(page, name).getByRole("button", { name: "Undo", exact: true });
    await type(page, `SELECT name FROM ${TABLE}`);
    await page.getByRole("button", { name: "Run query" }).tap();
    await expect(part(page, "Results")).toHaveAccessibleName("Results, 60 rows");
    await part(page, "Query").tap();
    await page.getByRole("button", { name: "Clear", exact: true }).tap();
    await type(page, typed);
    await page.getByRole("button", { name: "Clear", exact: true }).tap();
    await expect(panel(page, "query").getByRole("status").filter({ hasText: "Your query was cleared." })).toBeVisible();
    expect(await faults(page), "the line in Query").toEqual([]);
    await undo("query").tap();
    await expect(text).toHaveText(typed);
    await expect(undo("query")).toHaveCount(0);
    // An old query that runs again takes its place too, and is in Results.
    await part(page, "Sources").tap();
    await page.getByRole("tab", { name: "History" }).tap();
    const again = page.getByRole("button", { name: "Run again", exact: true });
    await again.tap();
    await expect(panel(page, "results").getByRole("status").filter({ hasText: "Your query was replaced." })).toBeVisible();
    expect(await faults(page), "the line in Results").toEqual([]);
    // Nothing of the part that closed is left to be pressed. What was pressed
    // last counts as pointed at on a phone, until something else is pressed.
    await expect(part(page, "Results")).toHaveAccessibleName("Results, 60 rows");
    const tools = await page.context().newCDPSession(page);
    await tools.send("DOM.enable");
    await tools.send("CSS.enable");
    const { root } = await tools.send("DOM.getDocument");
    const { nodeId } = await tools.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-history-card]" });
    await tools.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    for (const name of ["Run again", "Remove from history"]) await expect(page.locator(`[data-history-card] [aria-label="${name}"]`).first(), name).toBeHidden();
    await undo("results").tap();
    await expect(part(page, "Query")).toHaveAttribute("aria-selected", "true");
    await expect(text).toHaveText(typed);
  });

  test("keeps what was typed when the phone loads the page again that opened with a table", async ({ browser, baseURL }) => {
    const page = await sql(browser, baseURL!, FRAMES[0], `/sql?table=${TABLE}`);
    await expect(part(page, "Results")).toHaveAccessibleName("Results, 60 rows", { timeout: 60_000 });
    await part(page, "Query").tap();
    await page.getByRole("button", { name: "Clear", exact: true }).tap();
    await type(page, `SELECT depth FROM ${TABLE}`);
    await page.reload();
    await expect(page.locator(".cm-content")).toHaveText(`SELECT depth FROM ${TABLE}`, { timeout: 60_000 });
    await expect(page.locator('[data-name]').first()).toBeAttached();
    await expect(part(page, "Query")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".cm-content")).toHaveText(`SELECT depth FROM ${TABLE}`);
  });

  test("lets go of the editor with Run where the keyboard leaves no room for the tabs", async ({ browser, baseURL }) => {
    const page = await person(browser, baseURL!, { width: 844, height: 390 });
    await page.addInitScript(() => {
      const seen = Object.assign(new EventTarget(), { height: 180, offsetTop: 0, scale: 1, width: innerWidth });
      Object.defineProperty(window, "visualViewport", { value: seen });
    });
    await page.goto("/sql");
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 60_000 });
    await type(page, `SELECT name FROM ${TABLE}`);
    await expect(part(page, "Query")).toBeHidden();
    // A phone leaves the focus where it is as a button is pressed.
    await page.getByRole("button", { name: "Run query" }).dispatchEvent("click");
    await expect(panel(page, "results").locator("tbody tr").first()).toBeVisible();
    await expect(page.locator(".cm-content")).not.toBeFocused();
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

  test("leaves nothing of a closed part on the screen, in the way of a finger or of the keys", async ({ browser, baseURL }) => {
    for (const frame of [...FRAMES, { width: 844, height: 390 }]) {
      const page = await sql(browser, baseURL!, frame);
      await type(page, `SELECT * FROM ${TABLE}`);
      await page.getByRole("button", { name: "Run query" }).tap();
      await expect(part(page, "Results")).toHaveAccessibleName("Results, 60 rows");
      await panel(page, "results").getByRole("tab", { name: "Map" }).tap();
      const credit = panel(page, "results").locator(".maplibregl-ctrl-attrib");
      await expect(credit).toBeAttached({ timeout: 30_000 });
      // The credit is shown by a style of its own, as whatever else a part may
      // hold: here with a link over the whole of the part as well.
      await credit.evaluate((el) => el.classList.add("maplibregl-compact-show"));
      await panel(page, "results").evaluate((el) => {
        const over = Object.assign(document.createElement("a"), { href: "#over", textContent: "Over everything" });
        over.style.cssText = "position:absolute;inset:0;z-index:99;visibility:visible;pointer-events:auto";
        el.append(over);
      });
      for (const name of ["Sources", "Query"]) {
        await part(page, name).tap();
        await expect(part(page, name), `${name} at ${frame.width}`).toHaveAttribute("aria-selected", "true");
        expect(await underFinger(page, '[data-part="results"]'), `${name} at ${frame.width}`).toEqual([]);
        await expect(panel(page, "results")).toHaveCSS("opacity", "0");
        for (let i = 0; i < 25; i++) {
          await page.keyboard.press("Tab");
          expect(await page.evaluate(() => document.activeElement?.closest("[data-part]:not([data-open])")?.getAttribute("data-part") ?? null), `${name}, Tab ${i + 1}`).toBeNull();
          // After the last control the keys leave the page. Back in it, the
          // page is shown again once it has asked who is signed in.
          if (!(await page.evaluate(() => document.hasFocus()))) {
            await page.keyboard.press("Shift+Tab");
            break;
          }
        }
        await expect(part(page, name)).toBeVisible();
      }
      const asked = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/query");
      const run = (await page.getByRole("button", { name: "Run query" }).boundingBox())!;
      await page.touchscreen.tap(run.x + run.width / 2, run.y + run.height / 2);
      await asked;
      await expect(part(page, "Results")).toHaveAttribute("aria-selected", "true");
      // And the open part is under the finger again, link and all.
      await expect.poll(() => underFinger(page, '[data-part="results"]'), `Results at ${frame.width}`).not.toEqual([]);
    }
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
    const page = await person(browser, baseURL!, WIDE, DESK);
    await page.goto("/sql");
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("header")).toBeVisible();
    await expect(page.locator("[data-phone-top]")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute("data-phone-page");
    for (const name of ["Resize the tables pane", "Resize the editor"]) await expect(page.getByRole("separator", { name })).toBeVisible();
    // Loaded again where a table opened it, it has what was typed since.
    await page.goto(`/sql?table=${TABLE}`);
    const text = page.locator(".cm-content");
    await expect(text).toContainText(TABLE, { timeout: 60_000 });
    await text.fill(`SELECT depth FROM ${TABLE}`);
    await page.reload();
    await expect(page.locator(`[data-name="${TABLE}"]`)).toBeVisible({ timeout: 60_000 });
    await expect(text).toHaveText(`SELECT depth FROM ${TABLE}`);
  });
});
