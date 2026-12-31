// Download PNG pressed before the preview holds the whole map: with the
// widgets' answer held back, the button is busy and nothing is downloaded;
// with the answer the picture comes by itself, and it is the one that a press
// at rest gives. A dialog closed meanwhile downloads nothing.
import { readFileSync } from "node:fs";
import { test, expect, type BrowserContext, type Download, type Page } from "@playwright/test";
import { openBuilder, openCard, seed } from "./export-fixture";
import { pngDifference } from "./png-probes";
import { patchMap, routeHouse, trackConsole } from "./support";
import { isAllowedConsoleError } from "./console-allowlist";

/** The widgets' answers wait from now on, until they are let go. */
async function heldValues(context: BrowserContext): Promise<() => void> {
  let letGo: () => void = () => {};
  const gate = new Promise<void>((resolve) => { letGo = resolve; });
  await context.route("**/widget-values", async (route) => { await gate; await route.continue(); });
  return letGo;
}

async function pressedEarly(page: Page, mapId: string): Promise<{ downloads: Download[] }> {
  const downloads: Download[] = [];
  page.on("download", (download) => downloads.push(download));
  await openBuilder(page, mapId);
  await openCard(page);
  const button = page.locator("[data-export-download]");
  await button.click();
  await expect(button).toHaveText("Preparing image…");
  // Long enough for everything but the held answer to be there.
  await page.waitForTimeout(4_000);
  await expect(button).toHaveText("Preparing image…");
  expect(downloads).toHaveLength(0);
  return { downloads };
}

test("a picture asked for early comes with the widgets' answer, and holds it", async ({ page, context }) => {
  test.setTimeout(120_000);
  const consoleErrors = trackConsole(page);
  await routeHouse(context);
  const { mapId } = await seed(page);
  const letGo = await heldValues(context);
  const { downloads } = await pressedEarly(page, mapId);

  letGo();
  await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(1);
  const button = page.locator("[data-export-download]");
  await expect(button).toHaveText("Download PNG");
  const early = readFileSync((await downloads[0].path())!);

  const [again] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const rest = readFileSync((await again.path())!);
  const { sameSize, differing, width, height } = await pngDifference(page, early, rest);
  expect(sameSize).toBe(true);
  expect(differing / (width * height), "the early picture is the one taken at rest").toBeLessThan(0.0005);
  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});

test("the legend is in the place that the widgets' numbers leave it", async ({ page, context }) => {
  test.setTimeout(120_000);
  await routeHouse(context);
  const { mapId, layerId } = await seed(page);
  // Lists that are a line high until they are counted, over a legend that
  // stands in the lower right corner as long as there is room for it.
  const list = (field: string) => ({ id: `w-${field}`, type: "category", layerId, title: `By ${field}`, field, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true });
  await patchMap(page, mapId, { legendCorner: "bottom-right", widgets: [list("name"), list("riders"), list("ts")] });
  const letGo = await heldValues(context);
  const { downloads } = await pressedEarly(page, mapId);
  const frame = page.locator("[data-export-composition]");
  await expect(frame).not.toHaveAttribute("data-legend-placement", "docked");

  letGo();
  await expect.poll(() => downloads.length, { timeout: 30_000 }).toBe(1);
  await expect(frame).toHaveAttribute("data-legend-placement", "docked");
  const early = readFileSync((await downloads[0].path())!);
  const [again] = await Promise.all([page.waitForEvent("download"), page.locator("[data-export-download]").click()]);
  const { sameSize, differing, width, height } = await pngDifference(page, early, readFileSync((await again.path())!));
  expect(sameSize).toBe(true);
  expect(differing / (width * height), "the early picture is the one taken at rest").toBeLessThan(0.0005);
});

test("closing the dialog ends the wait, and nothing is downloaded", async ({ page, context }) => {
  test.setTimeout(120_000);
  await routeHouse(context);
  const { mapId } = await seed(page);
  const letGo = await heldValues(context);
  const { downloads } = await pressedEarly(page, mapId);

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Export image" })).toHaveCount(0);
  letGo();
  await page.waitForTimeout(4_000);
  expect(downloads).toHaveLength(0);
});
