import { test, expect, type Page } from "@playwright/test";
import { isAllowedConsoleError } from "./console-allowlist";
import { seedCsv, trackConsole } from "./support";

/**
 * The workflows list and the workflow page: the browser flow — create, open,
 * rename, the list's facts and filters, the remembered view, duplicate, the
 * two-click delete. Every fact the page shows is the API's; the chain is
 * authored through the API so the page renders what it is told.
 */

const runId = Date.now().toString(36);
const table = `wf_stations_${runId}`;
const fresh = `Reach ${runId}`;
const chainName = `Chain ${runId}`;

async function createChain(page: Page): Promise<string> {
  return page.evaluate(
    async ({ chainName, table }) => {
      const headers = { "content-type": "application/json" };
      const made = await fetch("/api/recipes", {
        method: "POST",
        headers,
        body: JSON.stringify({ name: chainName }),
      });
      if (!made.ok) throw new Error(await made.text());
      const { recipe } = (await made.json()) as { recipe: { id: string } };
      const steps = [
        { operation: "sql_step", parameters: { sql: `SELECT name FROM ${table}`, name: `${table}_one` } },
        { operation: "sql_step", parameters: { sql: `SELECT count(*) AS n FROM ${table}_one`, name: `${table}_two` } },
      ];
      for (const step of steps) {
        const added = await (async function readThenWriteWorkflowSetup() { const basis = await (await fetch(`/api/recipes/${recipe.id}`)).json(); return fetch(`/api/recipes/${recipe.id}/steps`, {
          method: "POST",
          headers: { ...headers, "X-Edit-Revision": basis.editRevision },
          body: JSON.stringify(step),
        }); })();
        if (!added.ok) throw new Error(await added.text());
      }
      return recipe.id;
    },
    { chainName, table },
  );
}

/** The list has answered. It describes every workflow of the instance, and
 * after the other journeys there are dozens: a slow machine takes seconds,
 * and longer for a list asked for while another is still being read. */
const listed = (page: Page) =>
  expect(page.locator('[data-list-shows="list"]')).toBeVisible({ timeout: 60_000 });

test("the workflows list: create, open, rename, facts, filters, view, duplicate, delete", async ({ page }) => {
  const consoleErrors = trackConsole(page);
  await page.goto("/workflows");
  await seedCsv(page, table, "name,lon,lat\nalex,13.41,52.52\nzoo,13.33,52.51\n");
  const chainId = await createChain(page);
  // The list's view is stored for the account, and other journeys change
  // it: the case starts from the grid it reads cards from.
  await page.evaluate(async () => {
    const r = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ viewPrefs: { workflows: { view: "grid" } } }),
    });
    if (!r.ok) throw new Error(await r.text());
  });
  await page.reload();
  await listed(page);

  await test.step("a card wears the API's facts: nodes, sources, and the status chip", async () => {
    const card = page.getByRole("article").filter({ hasText: chainName });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("2 nodes");
    await expect(card).toContainText("1 source");
    await expect(card).toContainText("Never run");
  });

  await test.step("the filters keep what the spec says", async () => {
    await page.getByRole("button", { name: /^Needs attention/ }).click();
    await expect(page.getByRole("article").filter({ hasText: chainName })).toHaveCount(0);
    await page.getByRole("button", { name: /^Never run/ }).click();
    await expect(page.getByRole("article").filter({ hasText: chainName })).toHaveCount(1);
    await page.getByRole("button", { name: /^All/ }).click();
    // A search with no match is a content result with its own note, not the
    // workspace-empty state: the heading keeps its button, and the block
    // offers to clear the search.
    await page.getByRole("button", { name: "List view" }).click();
    await page.getByRole("textbox", { name: "Search workflows" }).fill(`nothing named this ${runId}`);
    await expect(page.getByRole("heading", { name: /^No workflows match/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "New workflow" })).toHaveCount(1);
    await page.getByRole("textbox", { name: "Search workflows" }).fill("");
    await expect(page.getByRole("button", { name: `Open ${chainName}` })).toHaveCount(1);
    await page.getByRole("button", { name: "Grid view" }).click();
    await expect(page.getByRole("article").filter({ hasText: chainName })).toHaveCount(1);
  });

  await test.step("New workflow asks for a name, creates, and opens the page; the crumb renames and survives a reload", async () => {
    await page.getByRole("button", { name: "New workflow" }).first().click();
    const dialog = page.getByRole("dialog", { name: "New workflow" });
    await dialog.getByRole("textbox").fill(fresh);
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/\/workflows\/[0-9a-f-]+$/);
    await expect(page.locator("[data-workflow-frame]")).toContainText("No nodes yet");
    await page.getByRole("button", { name: fresh, exact: true }).click();
    await page.getByRole("textbox", { name: "Workflow name" }).fill(`${fresh} renamed`);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: `${fresh} renamed`, exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: `${fresh} renamed`, exact: true })).toBeVisible();
  });

  await test.step("opening a workflow reaches the canvas", async () => {
    await page.goto(`/workflows/${chainId}`);
    await expect(page.locator("[data-workflow-canvas]")).toBeVisible();
    // One source and two nodes, the nodes wearing the API's state.
    await expect(page.locator("[data-node]")).toHaveCount(3);
    await expect(page.locator("[data-node]").filter({ hasText: `${table}_one` })).toHaveAttribute("data-state", "never run");
  });

  await test.step("the view is remembered across a reload", async () => {
    await page.goto("/workflows");
    await listed(page);
    // The choice is stored by a write the click starts; a reload before it
    // lands reads the stored grid back.
    const stored = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/settings" && r.request().method() === "PATCH");
    await page.getByRole("button", { name: "List view" }).click();
    expect((await stored).ok()).toBe(true);
    await page.reload();
    await listed(page);
    await expect(page.getByRole("button", { name: "List view" })).toHaveAttribute("data-on", "true");
    await page.getByRole("button", { name: "Grid view" }).click();
  });

  await test.step("Duplicate makes a copy; Delete asks, Escape takes it back, and the answer deletes", async () => {
    const card = page.getByRole("article").filter({ hasText: chainName }).first();
    await card.hover();
    await card.getByRole("button", { name: `Duplicate ${chainName}` }).click();
    const copy = page.getByRole("article").filter({ hasText: `${chainName} copy` });
    await expect(copy).toHaveCount(1);
    await copy.hover();
    const bin = copy.getByRole("button", { name: `Delete ${chainName} copy` });
    await bin.click();
    const question = page.getByRole("dialog", { name: `Delete ${chainName} copy`, exact: true });
    // Neither node has run: no dataset would stay.
    await expect(question).toContainText("This can’t be undone. It has no datasets that would stay.");
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(bin).toBeFocused();
    await bin.click();
    await question.getByRole("button", { name: "Delete workflow", exact: true }).click();
    await expect(page.getByRole("article").filter({ hasText: `${chainName} copy` })).toHaveCount(0);
  });

  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});
