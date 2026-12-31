// What the SQL page says and where things stand: a missing table that is
// mended by a button, a result too big to show that is saved from there, the
// waiting sign, numbers in line, table names that are never cut, and the bar
// under the editor, which is one row at every width with Run query in one
// place. Run against a fresh scratch instance.
import { expect, test, type Page } from "@playwright/test";
import { consumeExpected, routeHouse, seedCsv, trackConsole } from "./support";

const runId = Date.now().toString(36);
const results = (page: Page) => page.getByRole("region", { name: "Results", exact: true });
const editor = (page: Page) => page.locator(".cm-content");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const row = (page: Page, name: string) => page.locator(`[data-name="${name}"]`);

async function typeSql(page: Page, sql: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await page.keyboard.insertText(sql);
  await page.keyboard.press("Escape");
}
async function runSql(page: Page, sql: string) {
  await typeSql(page, sql);
  await page.keyboard.press("ControlOrMeta+Enter");
}
/** Drags the edge of the list to `x`. */
async function dragList(page: Page, x: number) {
  const edge = (await page.getByRole("separator", { name: "Resize the tables pane" }).boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(x, edge.y + 200, { steps: 5 });
  await page.mouse.up();
}

test.beforeEach(async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/sql");
});

test("a table that is not there: its name, the likely one, and one button that writes it", async ({ page }) => {
  const errors = trackConsole(page);
  const table = `harbour_trips_${runId}`;
  await seedCsv(page, table, "name,day\na,1\nb,2\n");
  await page.reload();
  await expect(row(page, table)).toBeVisible();
  await runSql(page, `SELECT harbor_trips_${runId}.day\nFROM harbor_trips_${runId}`);
  const note = results(page).getByRole("alert");
  await expect(note).toContainText(`There is no table called harbor_trips_${runId} in your Sources. Did you mean ${table}?`);
  await expect(page.locator(".cm-sqlError")).toHaveText(`harbor_trips_${runId}`);
  await consumeExpected(errors, /\/api\/query/);
  // The note says all there is to say.
  await expect(note.getByText("Technical detail")).toHaveCount(0);

  await button(page, "Use that name").click();
  await expect(editor(page)).toHaveText(`SELECT ${table}.dayFROM ${table}`);
  await expect(page.locator(".cm-sqlChanged")).toHaveText(table);
  await expect(note).toHaveCount(0);
  await expect(page.getByText("Name changed. Run the query again.")).toBeVisible();
  // Not selected, or it would run alone.
  await expect(button(page, "Run query")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(results(page).getByRole("cell", { name: "2", exact: true }).last()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor(page)).toHaveText(`SELECT harbor_trips_${runId}.dayFROM harbor_trips_${runId}`);

  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.locator("[data-history-card]").filter({ hasText: "harbor_trips" })).toContainText("Failed: no such table");
});

test("the words offered at the caret go when the query runs from the keyboard", async ({ page }) => {
  await editor(page).click();
  await page.keyboard.type("SELECT 1 AS a, 2 AS b -- ");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("SEL");
  await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(results(page).getByRole("alert")).toBeVisible();
  await expect(page.locator(".cm-tooltip-autocomplete")).toHaveCount(0);
});

for (const [what, sql, count] of [
  ["one value over 2 MB", "SELECT range AS n, repeat('x', 3000000) AS v FROM range(3)", 3],
  ["rows over 32 MB together", "SELECT range AS n, repeat('x', 60000) AS v FROM range(700)", 700],
] as const) {
  test(`a result that is too big is kept from where it says so: ${what}`, async ({ page }) => {
    const errors = trackConsole(page);
    await runSql(page, "SELECT 5 AS five");
    await expect(results(page).getByRole("cell", { name: "5", exact: true })).toBeVisible();
    await runSql(page, sql);
    await expect(results(page).getByRole("heading", { name: "Too big to show here" })).toBeVisible({ timeout: 20_000 });
    await consumeExpected(errors, /\/api\/query/);
    // What is in the editor by now has nothing to do with it.
    await typeSql(page, "SELECT 1");
    await button(page, "Save as table").click();
    const name = `big_${count}_${runId}`;
    await page.getByLabel("Name for the new table").fill(name);
    await button(page, "Save").click();
    await expect(results(page).getByText(`Saved as ${name}.`)).toBeVisible({ timeout: 60_000 });
    await button(page, "Back to result").click();
    await expect(results(page).getByRole("cell", { name: "5", exact: true })).toBeVisible();
    await runSql(page, `SELECT count(*) AS n, min(length(v)) AS shortest FROM ${name}`);
    await expect(results(page).getByRole("cell", { name: String(count), exact: true })).toBeVisible();
  });
}

test("the empty area says that a query runs, and what was there is back after Cancel", async ({ page }) => {
  await page.route("**/api/query", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.fallback().catch(() => {});
  });
  await runSql(page, "SELECT 1");
  await expect(results(page).getByText("Running your query…")).toBeVisible();
  await expect(results(page).getByText("Nothing to show yet")).toBeHidden();
  // Not faded, as a result that stays in view is.
  expect(await results(page).getByText("Running your query…").evaluate((el) => {
    let least = 1;
    for (let at: Element | null = el; at; at = at.parentElement) least = Math.min(least, Number(getComputedStyle(at).opacity));
    return least;
  })).toBe(1);
  await button(page, "Cancel").click();
  await expect(results(page).getByText("Running your query…")).toHaveCount(0);
  await expect(results(page).getByText("Nothing to show yet")).toBeVisible();
});

test("numbers stand in line under their heading, also in a result without rows", async ({ page }) => {
  await runSql(page, "SELECT * FROM (VALUES ('a', 5, 1.5), ('b', 123456, 22.125)) t(word, whole, part)");
  await expect(results(page).getByRole("cell", { name: "123456", exact: true })).toBeVisible();
  const ends = await results(page).locator("table").evaluate((table) =>
    [2, 3].map((column) => [...table.querySelectorAll("tr")].map((line) => {
      const range = document.createRange();
      range.selectNodeContents(line.children[column]);
      return Math.round(range.getBoundingClientRect().right);
    })));
  for (const right of ends) expect(new Set(right).size, JSON.stringify(right)).toBe(1);
  await expect(results(page).getByRole("cell", { name: "1.500", exact: true })).toBeVisible();
  await runSql(page, "SELECT 1 AS whole, 'a' AS word LIMIT 0");
  await expect(results(page).getByText("The query ran and returned zero rows.")).toBeVisible();
  await expect(results(page).getByRole("columnheader", { name: /word/ })).toBeVisible();
});

test("a table's name is whole at every width of the list, and pointing at a row moves nothing", async ({ page }) => {
  const long = `every_bicycle_counting_station_of_the_city_since_2012_${runId}`;
  await seedCsv(page, long, "name\na\n");
  await page.reload();
  const name = row(page, long).getByText(long);
  await expect(name).toBeVisible();
  for (const x of [900, 100]) {
    await dragList(page, x);
    const [text, frame] = await name.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [range.getBoundingClientRect(), el.closest("[data-name]")!.getBoundingClientRect()].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
    });
    expect(text.right).toBeLessThanOrEqual(frame.right);
    expect(text.top).toBeGreaterThanOrEqual(frame.top);
    expect(text.bottom).toBeLessThanOrEqual(frame.bottom);
  }
  // In a long list the row is far down, and pointing at it would bring it up.
  await row(page, long).scrollIntoViewIfNeeded();
  const before = await row(page, long).boundingBox();
  await row(page, long).hover();
  await expect(row(page, long).getByRole("button", { name: "Open as SQL" })).toBeVisible();
  expect(await row(page, long).boundingBox()).toEqual(before);
});

test("the bar is one row with Run query whole at its end, in every state and down to its narrowest", async ({ page }) => {
  const bar = () => button(page, "Snippets").locator("xpath=ancestor::div[1]").evaluate((el) => {
    const frame = el.getBoundingClientRect();
    const last = el.lastElementChild!;
    return { height: Math.round(frame.height), over: el.scrollWidth - el.clientWidth, end: Math.round(frame.right - last.getBoundingClientRect().right), cut: last.scrollWidth > last.clientWidth };
  });
  const holds = async (what: string, end: number) => expect(await bar(), what).toEqual({ height: 47, over: 0, end, cut: false });
  // Written by the page, then changed: the bar says "edited" too. With a
  // dataset picked the snippet has no name left to fill in.
  const sites = `bar_sites_${runId}`;
  await seedCsv(page, sites, "name,longitude,latitude\na,13.4,52.5\n");
  await page.reload();
  await row(page, sites).click();
  await button(page, "Snippets").click();
  await page.getByRole("menuitem", { name: /Buffer/ }).click();
  await expect(editor(page)).toContainText(`FROM ${sites};`);
  await editor(page).click();
  await page.keyboard.type("--");
  await page.keyboard.press("Escape");
  await expect(page.getByText("edited", { exact: true })).toBeVisible();
  await holds("wide", 12);

  await page.setViewportSize({ width: 1121, height: 800 });
  await page.locator("header").getByRole("button", { name: "Open assistant" }).click();
  await dragList(page, 1100);
  await expect(page.getByText("edited", { exact: true })).toBeHidden();
  await holds("narrow", 8);
  await page.keyboard.press("ControlOrMeta+a");
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(button(page, "Run selection")).toBeVisible();
  await holds("with a selection", 8);
  await page.route("**/api/query", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.fallback().catch(() => {});
  });
  await button(page, "Run selection").click();
  await expect(button(page, "Cancel")).toBeVisible();
  await holds("while it runs", 8);
  await button(page, "Cancel").click();
  // Cut by the little room there is, and whole for who asks.
  await expect(page.locator('[data-hint="Cancelled."]')).toHaveAttribute("tabindex", "0");
  await holds("afterwards", 8);
  await expect(button(page, "Clear")).toBeVisible();
});

test("the list of keys works by keyboard", async ({ page }) => {
  const keys = button(page, "Keyboard shortcuts");
  const list = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await keys.focus();
  await page.keyboard.press("Enter");
  await expect(list).toBeFocused();
  await expect(list).toContainText("Search the tables");
  // Over the bar, and inside the window.
  expect((await list.boundingBox())!.y + (await list.boundingBox())!.height).toBeLessThanOrEqual((await keys.boundingBox())!.y);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(keys).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(list).toHaveCount(0);
  await expect(button(page, "Run query")).toBeFocused();
  await keys.click();
  await page.getByRole("region", { name: "Results", exact: true }).click();
  await expect(list).toHaveCount(0);
});
