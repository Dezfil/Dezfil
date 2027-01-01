import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { addLayer, createMap, FIXTURES_DIR, routeHouse, seedFile } from "./support";

/**
 * A query that is not finished and a tool's form that is half filled in are
 * there again when their window is opened on the same map, however it was
 * closed, until somebody starts fresh. What is left of them once the page was
 * loaded anew is e2e/typed-text-after-reload.spec.ts.
 *
 * Needs a server with a fresh data folder, as the other journeys do.
 */

const runId = Date.now().toString(36);
const table = `unfinished_${runId}`;

/** The three ways a window goes away. */
const WAYS = {
  Escape: async (page: Page) => {
    await page.keyboard.press("Escape");
  },
  "a click outside": async (page: Page) => {
    await page.mouse.click(4, 4);
  },
  "the cross": async (page: Page) => {
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  },
} as const;

async function openMap(page: Page, name: string) {
  await page.goto("/maps");
  const mapId = await createMap(page, `${name} ${runId}`);
  await addLayer(page, mapId, "Stops", `SELECT * FROM ${table}`);
  await page.goto(`/maps/${mapId}`);
  await expect(page.locator("[data-layer-select]")).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto("/data");
  await seedFile(page, `${table}.geojson`, readFileSync(path.join(FIXTURES_DIR, "stations.geojson"), "utf8"), "application/geo+json");
  await page.close();
});
test.beforeEach(async ({ context }) => { await routeHouse(context, { basemapStyleStub: true }); });

test("a typed query is there again after Escape, a click outside and the cross", async ({ page }) => {
  await openMap(page, "Query");
  const dialog = page.getByRole("dialog", { name: "Add layer" });
  const editor = page.getByRole("textbox", { name: "New layer SQL" });
  const open = () => page.getByRole("button", { name: "Add layer", exact: true }).first().click();
  const typed = `SELECT * FROM ${table} LIMIT 3`;
  await open();
  await dialog.getByRole("button", { name: "SQL query" }).click();
  await editor.click();
  await page.keyboard.insertText(typed);
  await expect(editor).toHaveText(typed);
  for (const [way, close] of Object.entries(WAYS)) {
    await test.step(way, async () => {
      // The list of names the editor offers would take the first Escape.
      await page.locator(".cm-tooltip-autocomplete").waitFor({ state: "hidden" });
      await close(page);
      await expect(dialog).toHaveCount(0);
      await open();
      await expect(editor).toHaveText(typed);
    });
  }
  await dialog.getByRole("button", { name: "Start fresh" }).click();
  await expect(editor).not.toContainText(typed);
});

test("a filled tool is there again after Escape and the cross, on this map only", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openMap(page, "Another");
  await openMap(page, "Tool");
  const distance = page.locator("[data-param='distance']");
  const tools = page.locator("[data-tools-control]");
  await tools.click();
  await page.locator("[data-operation='buffer']").click();
  await distance.fill("345");
  // In the field Escape takes the number back; once it is left, it closes the pane.
  await distance.press("Tab");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-parameter-form]")).toHaveCount(0);
  await tools.click();
  await expect(distance).toHaveValue("345");
  await page.locator("[data-drawer-dismiss]").click();
  await expect(page.locator("[data-parameter-form]")).toHaveCount(0);
  await tools.click();
  await expect(distance).toHaveValue("345");

  const visit = async (name: string) => {
    await page.getByRole("link", { name: "Maps", exact: true }).first().click();
    await page.getByRole("link", { name: new RegExp(`${name} ${runId}`) }).first().click();
    await expect(page.locator("[data-layer-select]")).toBeVisible();
    await tools.click();
  };
  await visit("Another");
  await expect(page.locator("[data-operation-picker]")).toBeVisible();
  await expect(distance).toHaveCount(0);
  await visit("Tool");
  await expect(distance).toHaveValue("345");
});
