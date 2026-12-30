// Widget visibility: the eye button kept by a field ruling
// — named for what it does and for its widget — whose
// pointer and keyboard operation changes visibility and nothing else:
// not the row's expansion, not the tab-level publication setting.
// Persistence through reload, honest published inclusion, the kinds by
// the names a person reads, and the row's menu: its editor, and Delete
// with the focus going on to what is left and Undo bringing it back.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isAllowedConsoleError } from "./console-allowlist";
import {
  addLayer,
  createMap,
  patchMap,
  publishMap,
  seedCsv,
  trackConsole,
} from "./support";

const FIXTURES_DIR = path.join(__dirname, "fixtures");
const runId = Date.now().toString(36);
const table = `wsw_${runId}`;

const WIDE = { width: 1440, height: 900 };
test.use({ viewport: WIDE });

const KINDS = ["Note", "Number", "Categories", "Histogram"] as const;

async function seedMap(page: Page) {
  await page.goto("/maps");
  const csv = readFileSync(path.join(FIXTURES_DIR, "stations.csv"), "utf8");
  await seedCsv(page, table, csv);
  const mapId = await createMap(page, `switches ${runId}`);
  const layerId = await addLayer(
    page,
    mapId,
    "alpha",
    `SELECT * FROM "${table}"`,
  );
  await patchMap(page, mapId, {
    widgetsPublished: true,
    widgets: [
      {
        id: "w-note",
        type: "note",
        layerId: null,
        title: "Notes",
        field: null,
        agg: "count",
        aggField: null,
        unit: null,
        note: "A note.",
        format: null,
        visible: true,
      },
      {
        id: "w-formula",
        type: "formula",
        layerId,
        title: "Total",
        field: null,
        agg: "count",
        aggField: null,
        unit: null,
        note: null,
        format: null,
        visible: true,
      },
      {
        id: "w-category",
        type: "category",
        layerId,
        title: "By kind",
        field: "kind",
        agg: "count",
        aggField: null,
        unit: null,
        note: null,
        format: null,
        visible: true,
      },
      {
        id: "w-hist",
        type: "histogram",
        layerId,
        title: "Riders",
        field: "riders",
        agg: "count",
        aggField: null,
        unit: null,
        note: null,
        format: null,
        visible: true,
      },
    ],
  });
  return { mapId };
}

const widgetsField = (page: Page, mapId: string) =>
  page.evaluate(async (id) => {
    const r = await fetch(`/api/maps/${id}`, { cache: "no-store" });
    if (!r.ok) throw new Error(await r.text());
    const m = (await r.json()) as {
      widgetsPublished: boolean;
      widgets: { id: string; visible: boolean }[];
    };
    return {
      published: m.widgetsPublished,
      visible: Object.fromEntries(m.widgets.map((w) => [w.id, w.visible])),
    };
  }, mapId);

test("the eye button flips exactly one truth, by pointer and by keyboard", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const consoleErrors = trackConsole(page);
  const { mapId } = await seedMap(page);
  await page.goto(`/maps/${mapId}`);
  await page
    .getByRole("tablist", { name: "Builder panels" })
    .getByRole("tab", { name: "Widgets" })
    .click();

  // Captions read the kind word alone — all four kinds, nothing after.
  await expect(
    page.locator("[data-widget-row] small"),
  ).toHaveText([...KINDS]);

  // Every row carries its named eye button; no
  // switch sits inside a widget row — the tab-level published switch
  // is the tab's only one.
  await expect(
    page.locator("[data-widget-row]").getByRole("switch"),
  ).toHaveCount(0);
  for (const name of ["Hide note Notes", "Hide widget Total", "Hide widget By kind", "Hide widget Riders"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }

  // Pointer: one click hides exactly that widget; the row stays
  // collapsed and the tab-level publication setting stays true.
  const riderHead = page.getByRole("button", { name: "Riders widget" });
  await page.getByRole("button", { name: "Hide widget Riders" }).click();
  await expect(
    page.getByRole("button", { name: "Show widget Riders" }),
  ).toHaveAttribute("data-hint", "Show widget");
  await expect(riderHead).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(async () => (await widgetsField(page, mapId)).visible["w-hist"])
    .toBe(false);
  const after = await widgetsField(page, mapId);
  expect(after.published).toBe(true);
  expect(after.visible["w-note"]).toBe(true);
  expect(after.visible["w-formula"]).toBe(true);
  expect(after.visible["w-category"]).toBe(true);

  // It survives a reload.
  await page.reload();
  await page
    .getByRole("tablist", { name: "Builder panels" })
    .getByRole("tab", { name: "Widgets" })
    .click();
  await expect(page.getByRole("button", { name: "Show widget Riders" })).toBeVisible();

  // Keyboard: Enter on the focused button shows it again, and the row
  // it sits in still does not expand.
  await page.getByRole("button", { name: "Show widget Riders" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Hide widget Riders" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Riders widget" }),
  ).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(async () => (await widgetsField(page, mapId)).visible["w-hist"])
    .toBe(true);

  expect(
    consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url)),
  ).toEqual([]);
});

test("a row's menu opens its editor and deletes it, by keyboard, and Undo brings it back", async ({ page }) => {
  test.setTimeout(240_000);
  const consoleErrors = trackConsole(page);
  const { mapId } = await seedMap(page);
  await page.goto(`/maps/${mapId}`);
  await page.getByRole("tablist", { name: "Builder panels" }).getByRole("tab", { name: "Widgets" }).click();
  const rows = page.locator("[data-widget-head]");
  await expect(rows).toHaveCount(4);

  // The note's menu calls it a note, and the bin is gone from every row.
  await page.getByRole("button", { name: "Note menu for Notes", exact: true }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Note options", "Delete note"]);
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-widget-row]").getByRole("button", { name: /^Delete/ })).toHaveCount(0);

  // Widget options opens the row's own editor, and asked again keeps what is typed.
  const menu = page.getByRole("button", { name: "Widget menu for Riders", exact: true });
  await menu.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Riders widget" })).toHaveAttribute("aria-expanded", "true");
  const title = page.locator("[data-widget-form]").getByLabel("Title");
  await title.fill("Riders by day");
  await menu.click();
  await page.getByRole("menuitem", { name: "Widget options" }).click();
  await expect(title).toHaveValue("Riders by day");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // Undo takes changes that follow each other within three seconds as one, and the widgets were just made.
  await page.waitForTimeout(3_200);
  // Delete from the middle hands the focus to the next row, from the end to Add widget.
  await page.getByRole("button", { name: "Widget menu for By kind", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Riders widget" })).toBeFocused();
  await menu.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Add widget" })).toBeFocused();
  await expect.poll(async () => Object.keys((await widgetsField(page, mapId)).visible)).toEqual(["w-note", "w-formula"]);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await expect(page.getByRole("button", { name: "Riders widget" })).toBeVisible();

  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});

test("a refreshed published view includes a widget exactly when its eye is open", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const consoleErrors = trackConsole(page);
  const { mapId } = await seedMap(page);
  await page.goto(`/maps/${mapId}`);
  await page
    .getByRole("tablist", { name: "Builder panels" })
    .getByRole("tab", { name: "Widgets" })
    .click();
  await page.getByRole("button", { name: "Hide widget By kind" }).click();
  await expect
    .poll(async () => (await widgetsField(page, mapId)).visible["w-category"])
    .toBe(false);

  const token = await publishMap(page, mapId);
  await page.goto(`/v/${token}`);
  await expect(page.getByText("Riders", { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("By kind", { exact: true })).toHaveCount(0);

  expect(
    consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url)),
  ).toEqual([]);
});
