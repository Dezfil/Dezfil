// Run against a provisioned instance. The console and inspection use actual
// oversized results; inspection shows long text as an excerpt, so its refused
// case holds the text in a list. Add data exercises its existing failed-preview place
// with the exact real-route refusal captured by the console request.
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FIXTURES_DIR, routeHouse, listAnswered } from "./support";
import { datasetBudgetSQL, nestedBudgetSQL } from "../test-support/result-budget-browser.mjs";

const sentence = "The result is too large to return: more than 32 MB in total, or one non-geometry value over 2 MB. Select fewer rows or columns, or shorten the value.";
const sql = "SELECT repeat('x', 1000000) AS payload FROM range(40)";
// Failure controls alter the browser's received copy or completion.
const seed = process.env.DEZFIL_RESULT_BUDGET_BROWSER_SEED;
test.beforeEach(async ({ page }) => {
  if (seed === "wrong-copy") await page.route("**/api/query", async route => {
    const response = await route.fetch();
    if (response.status() !== 422) return route.fulfill({ response });
    const body = await response.json(); body.error.message = "Seeded wrong refusal sentence.";
    await route.fulfill({ response, json: body });
  });
  if (seed === "stale-busy") await page.addInitScript(() => {
    const native = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await native(...args);
      if (new URL(response.url).pathname === "/api/query" && response.status === 422) return new Promise<Response>(() => {});
      return response;
    };
  });
});
async function typeSql(page: Page, value: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.press("Delete");
  await page.keyboard.insertText(value); await page.keyboard.press("Escape");
}
test("console refusal settles, retains SQL and admits a narrower retry", async ({ page, context }) => {
  await routeHouse(context); await page.goto("/sql");
  await typeSql(page, sql);
  const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/query" && r.request().method() === "POST");
  await page.getByRole("button", { name: "Run query", exact: true }).click();
  expect((await response).status()).toBe(422);
  const results = page.getByRole("region", { name: "Results", exact: true });
  const note = results.getByRole("alert");
  await expect(page.getByRole("button", { name: "Run query", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
  await expect(note).toContainText("Too big to show here");
  await results.getByText("Technical detail").click();
  await expect(results.getByText("query_result_too_large", { exact: false })).toContainText(sentence);
  await expect(page.locator(".cm-content")).toHaveText(sql);
  await typeSql(page, "SELECT 42 AS answer"); await page.getByRole("button", { name: "Run query", exact: true }).click();
  await expect(page.getByRole("cell", { name: "42", exact: true })).toBeVisible(); await expect(note).toHaveCount(0);
});
test("long text inspection opens with its excerpt; refused inspection shows the sentence and cannot open its geometry panel", async ({ page, context }) => {
  await routeHouse(context);
  for (const [fixture, fits] of [[datasetBudgetSQL(2), true], [datasetBudgetSQL(2097151), true], [nestedBudgetSQL(2097151), false]] as const) {
    const name = `budget_${randomUUID().replaceAll("-", "")}`;
    const file = await page.request.post("/api/query/export", { data: { sql: fixture, format: "geoparquet" } });
    expect(file.status()).toBe(200);
    const uploaded = await page.request.post("/api/tables", { multipart: { file: { name: `${name}.parquet`, mimeType: "application/octet-stream", buffer: await file.body() } } });
    expect(uploaded.status()).toBe(201); const table = await uploaded.json();
    expect(table.geometryColumn).toBeNull();
    try {
      for (const suffix of ["", "?geometry=set"]) {
        const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/tables/${encodeURIComponent(table.name)}` && r.request().method() === "GET");
        await page.goto(`/tables/${encodeURIComponent(table.name)}${suffix}`);
        expect((await response).status()).toBe(fits ? 200 : 422);
        const panel = page.locator("[data-set-geometry-panel]");
        const door = page.locator('[data-set-geometry-door="primary"]');
        if (fits) {
          // The address that asks for the panel opens it by itself, and an
          // open panel takes the place of its button.
          if (!suffix) {
            await expect(door).toBeVisible();
            await expect(panel).toHaveCount(0);
            await door.click();
          }
          await expect(panel).toBeVisible();
          await expect(door).toHaveCount(0);
        } else {
          const note = page.getByRole("main").getByRole("alert");
          await expect(note.getByText(sentence, { exact: true })).toBeVisible();
          await expect(note.getByRole("button", { name: "Try again", exact: true })).toBeEnabled();
          await expect(panel).toHaveCount(0);
          await expect(page.locator("[data-set-geometry-door]")).toHaveCount(0);
        }
      }
    } finally { expect((await page.request.delete(`/api/tables/${table.name}`)).status()).toBe(204); }
  }
});
test("Add data displays the same refusal in its existing geometry preview error place", async ({ page, context }) => {
  await routeHouse(context); await page.goto("/data");
  const captured = await page.request.post("/api/query", { data: { sql } });
  expect(captured.status()).toBe(422);
  const refusal = await captured.json(); expect(refusal).toEqual({ error: { code: "query_result_too_large", message: sentence } });
  const name = `budget_${randomUUID().replaceAll("-", "")}`;
  let landed: string | undefined;
  const created = page.waitForResponse(response => new URL(response.url()).pathname === "/api/tables" && response.request().method() === "POST");
  await page.route("**/api/tables/*/geometry/preview", route => route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify(refusal) }));
  try {
    await listAnswered(page);
    await page.getByRole("button", { name: "Add data", exact: true }).first().click();
    // Columns that can hold coordinates, so the step asks for a preview of them by itself.
    await page.locator('input[type="file"]').setInputFiles({ name: `${name}.csv`, mimeType: "text/csv", buffer: readFileSync(path.join(FIXTURES_DIR, "column-matching-pair.csv")) });
    const upload = await created; expect(upload.status()).toBe(201); landed = (await upload.json()).name;
    const dialog = page.getByRole("dialog", { name: "Add data" });
    await expect(dialog.locator("[data-column-matching]")).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText(sentence);
    await expect(dialog.getByRole("button", { name: "Keep without geometry", exact: true })).toBeEnabled();
  } finally {
    await page.unroute("**/api/tables/*/geometry/preview");
    if (landed) expect((await page.request.delete(`/api/tables/${landed}`)).status()).toBe(204);
  }
});
