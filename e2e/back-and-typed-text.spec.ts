import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { addLayer, createMap, FIXTURES_DIR, layerSaveArrived, readLayer, seedCsv } from "./support";

/**
 * The browser's Back with something typed in a field that saves when it is
 * left: the page before opens once the server has it, and otherwise the page
 * stays, with the field and the reason.
 *
 * Needs a server with a fresh data folder, as the other journeys do.
 */

const runId = Date.now().toString(36);
const table = `back_${runId}`;
let nth = 0;

/** A map opened from the list, as a person opens it, with its legend title
 * typed over and not left. */
async function typeTitle(page: Page, typed: string) {
  const name = `Back ${runId} ${++nth}`;
  await page.goto("/maps");
  const mapId = await createMap(page, name);
  const layerId = await addLayer(page, mapId, "Stations", `SELECT * FROM ${table}`);
  await page.reload();
  await page.getByRole("link", { name: new RegExp(name) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/maps/${mapId}`));
  await page.getByRole("tab", { name: "Legend" }).click();
  const title = page.getByRole("textbox", { name: "Legend title, Stations" });
  await title.fill(typed);
  await expect(title).toBeFocused();
  return { layerId, title, url: page.url() };
}
const back = (page: Page) => page.evaluate(() => { history.back(); });
const savedTitle = async (page: Page, id: string) => (await readLayer<{ legendTitle: string | null }>(page, id)).legendTitle;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await page.goto("/maps");
  await seedCsv(page, table, readFileSync(path.join(FIXTURES_DIR, "stations.csv"), "utf8"));
  await page.close();
});

test("a typed legend title is stored before Back opens the page before", async ({ page }) => {
  const { layerId } = await typeTitle(page, "Where trains stop");
  await Promise.all([layerSaveArrived(page), back(page)]);
  await expect(page).toHaveURL(/\/maps$/);
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
  expect(await savedTitle(page, layerId)).toBe("Where trains stop");
});

test("Back waits for a slow save, and says so", async ({ page }) => {
  const { layerId, url } = await typeTitle(page, "Slowly stored");
  await page.route(`**/api/layers/${layerId}`, async (route) => {
    if (route.request().method() === "PATCH") await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await back(page);
  await expect(page.locator("[data-step-wait]")).toHaveText("Saving your change…");
  await expect(page.getByRole("tab", { name: "Legend" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
  expect(page.url()).not.toBe(url);
  expect(await savedTitle(page, layerId)).toBe("Slowly stored");
});

test("a refused save keeps the page at its address, with the title and the reason; a second Back asks", async ({ page }) => {
  const { layerId, title, url } = await typeTitle(page, "Refused");
  await page.route(`**/api/layers/${layerId}`, (route) => route.request().method() === "PATCH"
    ? route.fulfill({ status: 400, json: { error: { code: "invalid_request", message: "This title is not allowed." } } })
    : route.continue());
  await back(page);
  await expect(page.locator("[data-map-error][data-kept]")).toContainText("This title is not allowed.");
  await expect(page).toHaveURL(url);
  await expect(title).toHaveValue("Refused");
  await expect(title).toBeFocused();
  // Nothing typed since: the step means it, and the browser asks.
  const [question] = await Promise.all([page.waitForEvent("dialog"), back(page)]);
  expect(question.type()).toBe("beforeunload");
  await question.accept();
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
  expect(await savedTitle(page, layerId)).toBeNull();
});

test("a server that does not answer keeps the page, and the title is stored once it does", async ({ page }) => {
  const { layerId, title, url } = await typeTitle(page, "Not answered");
  let gone = true;
  await page.route(`**/api/layers/${layerId}`, (route) => route.request().method() === "PATCH" && gone ? route.abort() : route.continue());
  await back(page);
  await expect(page.locator("[data-step-wait]")).toHaveText("Your change is not saved yet. Go back again to leave without it.");
  await expect(page).toHaveURL(url);
  await expect(title).toHaveValue("Not answered");
  gone = false;
  await expect.poll(() => savedTitle(page, layerId), { timeout: 30_000 }).toBe("Not answered");
  await expect(page.locator("[data-step-wait]")).toHaveText("");
});

test("what a step that waits says covers neither the legend nor the coordinates", async ({ page }) => {
  const { layerId } = await typeTitle(page, "Where trains stop");
  await page.route(`**/api/layers/${layerId}`, (route) => route.request().method() === "PATCH" ? route.abort() : route.continue());
  const legend = page.locator("[data-map-legend]").filter({ visible: true });
  await expect(legend).toBeVisible();
  // The pointer over the map brings the coordinates into the line at the foot.
  await page.mouse.move(850, 400);
  const foot = page.locator("[data-status-bar]");
  await expect(foot).toBeVisible();
  /** The boxes the sentence is seen in: one, whichever line shows it. */
  const seen = (words: string) => page.evaluate((text) => [...document.querySelectorAll<HTMLElement>("[data-step-wait], [data-save-status-chip]")]
    .filter((line) => line.textContent?.includes(text) && getComputedStyle(line).visibility === "visible" && getComputedStyle(line).opacity === "1")
    .map((line) => line.getBoundingClientRect().toJSON() as { left: number; right: number; top: number; bottom: number }), words);
  await back(page);
  for (const words of ["Saving your change…", "Your change is not saved yet. Go back again to leave without it."]) {
    await expect.poll(async () => (await seen(words)).length, { message: words }).toBe(1);
    const [line] = await seen(words);
    for (const covered of [legend, foot]) {
      const box = (await covered.boundingBox())!;
      const beside = line.right <= box.x || line.left >= box.x + box.width || line.bottom <= box.y || line.top >= box.y + box.height;
      expect(beside, `${words} stands clear of ${covered}`).toBe(true);
    }
  }
});

test("with nothing typed Back opens the page before at once", async ({ page }) => {
  const { title } = await typeTitle(page, "");
  await title.press("Escape");
  await back(page);
  await expect(page.getByRole("heading", { name: "Maps", exact: true })).toBeVisible();
});
