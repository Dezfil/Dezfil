// What is typed in a widget's editor and not saved stays with its widget:
// with its row closed, while another widget is written, behind the card's own
// menu on the map, and with a card that an Undo took away. Leaving the page
// asks. Environment: an isolated server, run with DEZFIL_BASE_URL at it.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, patchMap, routeHouse } from "./support";

const run = Date.now().toString(36);
const note = (id: string, title: string, text: string) => ({ id, type: "note", layerId: null, title, field: null, agg: "count", aggField: null, unit: null, note: text, format: null, visible: true });

test.beforeEach(async ({ context }) => { await routeHouse(context, { basemapStyleStub: true }); });

async function open(page: Page, widgets: object[]): Promise<string> {
  await page.goto("/maps");
  const id = await createMap(page, `written ${run}`);
  if (widgets.length) await patchMap(page, id, { widgets });
  await page.goto(`/maps/${id}`);
  await page.getByRole("tablist", { name: "Builder panels" }).getByRole("tab", { name: "Widgets" }).click();
  return id;
}
const head = (page: Page, title: string) => page.locator("[data-widget-head]").filter({ hasText: title });
const text = (page: Page) => page.locator("[data-widget-form] textarea");
const stored = (page: Page, id: string) => page.evaluate(async (map) => {
  const { widgets } = (await (await fetch(`/api/maps/${map}`, { cache: "no-store" })).json()) as { widgets: { note: string }[] };
  return widgets.map((widget) => widget.note);
}, id);

test("typed text stays with its widget until it is saved, and leaving the page asks", async ({ page }) => {
  const id = await open(page, [note("w-about", "About", "Counted by hand"), note("w-news", "News", "Nothing yet")]);
  await head(page, "About").click();
  await text(page).fill("Counted by the city");
  await head(page, "About").click();
  await expect(text(page)).toHaveCount(0);
  await expect(head(page, "About")).toContainText("Unsaved");
  await expect(page.getByRole("tab", { name: "Widgets, unsaved changes" })).toBeVisible();

  // Another widget is written, and the card on the map asks for the first one.
  await head(page, "News").click();
  await text(page).fill("Open again");
  await page.locator('[data-widget-card="note"]').filter({ hasText: "About" }).getByRole("button", { name: "Widget menu" }).click();
  await page.getByRole("menuitem", { name: "Note options" }).click();
  await expect(text(page)).toHaveValue("Counted by the city");

  // Reloading asks; staying keeps both.
  const asked = page.waitForEvent("dialog");
  const reloading = page.reload({ timeout: 4_000 }).catch(() => null);
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await reloading;
  await expect(text(page)).toHaveValue("Counted by the city");
  await expect(head(page, "News")).toContainText("Unsaved");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => stored(page, id)).toEqual(["Counted by the city", "Nothing yet"]);
  await head(page, "News").click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => stored(page, id)).toEqual(["Counted by the city", "Open again"]);
  await expect(page.getByRole("tab", { name: "Widgets", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("tab", { name: "Widgets" })).toBeVisible();
});

test("a widget that Undo takes away leaves the map, and its typed text can be added again", async ({ page }) => {
  const id = await open(page, []);
  await page.getByRole("button", { name: "Add widget" }).click();
  await page.locator('[data-add-type="note"]').click();
  await text(page).fill("First words");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect.poll(() => stored(page, id)).toEqual(["First words"]);
  await page.locator("[data-widget-head]").click();
  await text(page).fill("Second words");
  const card = page.locator("[data-widget-card]");
  await expect(card).toContainText("Second words");
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(card).toHaveCount(0);
  await expect(text(page)).toHaveValue("Second words");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect.poll(() => stored(page, id)).toEqual(["Second words"]);
  await expect(card).toContainText("Second words");
});

test("a look at the other kinds gives the typed text back, and Save sends the chosen kind's alone", async ({ page }) => {
  const id = await open(page, [note("w-about", "About", "Counted by hand")]);
  const kind = (name: string) => page.locator(`[data-add-type="${name}"]`).click();
  await addLayer(page, id, "Numbers", "SELECT 1 AS n, ST_Point(8.24, 50.08) AS geom");
  await page.reload();
  await page.getByRole("tab", { name: "Widgets" }).click();
  await head(page, "About").click();
  await kind("formula");
  await page.getByRole("textbox", { name: "Unit" }).fill("bridges");
  await kind("note");
  await expect(text(page)).toHaveValue("Counted by hand");
  await text(page).fill("Counted by the city");
  for (const other of ["histogram", "category", "formula"]) await kind(other);
  await expect(page.getByRole("textbox", { name: "Unit" })).toHaveValue("bridges");
  await kind("note");
  await expect(text(page)).toHaveValue("Counted by the city");
  await expect(page.locator('[data-widget-card="note"]')).toContainText("Counted by the city");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => stored(page, id)).toEqual(["Counted by the city"]);
});

test("once somebody else was faster, the card offers the text that waits for a kind that is not shown", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const id = await open(page, [note("w-about", "About", "Counted by hand"), note("w-news", "News", "Nothing yet")]);
  await addLayer(page, id, "Numbers", "SELECT 1 AS n, ST_Point(8.24, 50.08) AS geom");
  await page.reload();
  await page.getByRole("tab", { name: "Widgets" }).click();
  await head(page, "About").click();
  await text(page).fill("Counted by the city\nin May");
  await page.locator('[data-add-type="formula"]').click();
  await page.getByRole("textbox", { name: "Unit" }).fill("bridges");
  // Saved by another page; the next change here comes too late.
  await patchMap(page, id, { name: `faster ${run}` });
  await head(page, "News").getByRole("button", { name: "Hide" }).click();
  const card = page.locator("[data-stale-recovery]");
  await expect(card).toContainText("You saved a newer version of this map somewhere else");
  await card.getByRole("button", { name: "Reload…" }).click();
  const lost = card.locator("[data-state-list] li");
  await expect(lost).toHaveText([/^Widget About\s*Changed\.\s*Copy text$/, /^Widget About\s*Typed for Note: “Counted by the city”\.\s*Copy text$/, /^Note News\s*Hidden\.$/]);
  const copied = async (row: number) => { await lost.nth(row).getByRole("button", { name: "Copy text" }).click(); return page.evaluate(() => navigator.clipboard.readText()); };
  await expect.poll(() => copied(0)).toBe("bridges");
  await expect.poll(() => copied(1)).toBe("Counted by the city\nin May");
  await expect(head(page, "News")).toHaveAccessibleName("News widget, unsaved");
});

test("the card offers the text that waits for another kind too where the widget was opened again before its save was answered", async ({ page }) => {
  const id = await open(page, []);
  const layerId = await addLayer(page, id, "Numbers", "SELECT 1 AS n, ST_Point(8.24, 50.08) AS geom");
  await patchMap(page, id, { widgets: [{ ...note("w-stops", "Stops", ""), type: "formula", layerId, note: null }] });
  await page.reload();
  await page.getByRole("tab", { name: "Widgets" }).click();
  await head(page, "Stops").click();
  await page.locator('[data-add-type="note"]').click();
  await text(page).fill("Counted by the city");
  await page.locator('[data-add-type="formula"]').click();
  await page.getByRole("textbox", { name: "Title" }).fill("All stops");
  // The save waits on its way until somebody else has saved.
  let arrived = () => {}, goOn = () => {};
  const waits = new Promise<void>((resolve) => { arrived = resolve; }), held = new Promise<void>((resolve) => { goOn = resolve; });
  await page.route(`**/api/maps/${id}`, async (route) => {
    if (route.request().method() === "PATCH" && route.request().postData()?.includes("All stops")) { arrived(); await held; }
    await route.fallback();
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await waits;
  await head(page, "All stops").click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("All stops");
  await expect(head(page, "All stops")).not.toContainText("Unsaved");
  await patchMap(page, id, { name: `faster ${run}` });
  goOn();
  const card = page.locator("[data-stale-recovery]");
  await card.getByRole("button", { name: "Reload…" }).click();
  await expect(card.locator("[data-state-list] li")).toHaveText([/^Widget All stops\s*Changed\.$/, /^Widget All stops\s*Typed for Note: “Counted by the city”\.\s*Copy text$/]);
  await expect(head(page, "All stops")).toContainText("Unsaved");
});

test("a widget that is deleted comes back with its typed text by Undo", async ({ page }) => {
  const id = await open(page, [note("w-about", "About", "Counted by hand"), note("w-news", "News", "Nothing yet")]);
  // The history joins changes of one kind that follow each other at once: another one between them.
  await patchMap(page, id, { name: `deleted ${run}` });
  await page.reload();
  await page.getByRole("tab", { name: "Widgets" }).click();
  await head(page, "About").click();
  await text(page).fill("Counted by the city");
  await page.getByRole("button", { name: "Note menu for About" }).click();
  await page.getByRole("menuitem", { name: "Delete note" }).click();
  await expect(head(page, "About")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Widgets", exact: true })).toBeVisible();
  await expect.poll(() => stored(page, id)).toEqual(["Nothing yet"]);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(head(page, "About")).toContainText("Unsaved");
  await head(page, "About").click();
  await expect(text(page)).toHaveValue("Counted by the city");
  await expect.poll(() => stored(page, id)).toEqual(["Counted by hand", "Nothing yet"]);
});

test("the Publish panel says that typed text is not in the map, and publishes all the same", async ({ page }) => {
  await open(page, [note("w-about", "About", "Counted by hand")]);
  const says = page.locator("#publish-popover").getByText("Your unsaved changes are not in it.");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByRole("button", { name: "Publish map" })).toBeVisible();
  await expect(says).toHaveCount(0);
  await page.keyboard.press("Escape");
  await head(page, "About").click();
  await text(page).fill("Counted by the city");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(says).toBeVisible();
  await page.getByRole("button", { name: "Publish map" }).click();
  await expect(page.locator("[data-publish-url]")).toBeVisible();
  await expect(says).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Published" }).click();
  await expect(page.locator("[data-publish-url]")).toBeVisible();
  await expect(says).toHaveCount(0);
});

test("the four tabs fit the panel in a narrow window while one of them has the dot", async ({ page }) => {
  await open(page, [note("w-about", "About", "Counted by hand")]);
  await head(page, "About").click();
  await text(page).fill("Counted by the city");
  const panel = page.locator("[data-builder-pane]"), tabs = page.getByRole("tablist", { name: "Builder panels" }).getByRole("tab");
  await expect(panel.locator("[data-unsaved-dot]")).toBeVisible();
  for (const width of [1024, 1100, 1280]) {
    await page.setViewportSize({ width, height: 640 });
    await expect.poll(async () => {
      const edge = (await panel.boundingBox())!, last = (await tabs.last().boundingBox())!;
      return last.x + last.width <= edge.x + edge.width - 8;
    }, { message: `${width} wide` }).toBe(true);
    const dot = (await panel.locator("[data-unsaved-dot]").boundingBox())!, after = await tabs.last().evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect().left; });
    expect(dot.x + dot.width, `${width} wide`).toBeLessThan(after);
  }
});
