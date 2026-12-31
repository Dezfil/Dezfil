import { expect, test, type Locator, type Page } from "@playwright/test";
import { routeHouse, seedCsv } from "./support";

/**
 * A long name, or one long word, stays inside the box it stands in, and what
 * can be pressed beside it stays in reach.
 */
const run = Date.now().toString(36);
const WORD = "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft".repeat(3).slice(0, 110);

const post = async (page: Page, path: string, data: unknown) => {
  const answer = await page.request.post(path, { data });
  expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
  return (await answer.json()) as Record<string, unknown>;
};
/** How many pixels an element stands out of a box on the right, and the page scrolls sideways. */
const over = async (page: Page, inner: Locator, box: Locator) => {
  const [a, b] = [(await inner.boundingBox())!, (await box.boundingBox())!];
  const page_ = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  return [Math.max(0, Math.round(a.x + a.width - b.x - b.width)), page_];
};
/** How many pixels of a box's content are cut off at its right. */
const cut = (box: Locator) => box.evaluate((el) => el.scrollWidth - el.clientWidth);

test.beforeEach(async ({ context }) => { await routeHouse(context, { basemapStyleStub: true }); });

test("a dataset saved from a query with a long name is named whole on the SQL page", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto("/sql");
  const name = `long_${run}_${"measurements_of_all_stations".repeat(4)}`.slice(0, 63);
  await page.locator(".cm-content").click();
  await page.keyboard.insertText("SELECT 1 AS a");
  await page.keyboard.press("ControlOrMeta+Enter");
  const results = page.getByRole("region", { name: "Results", exact: true });
  await expect(results.getByRole("cell", { name: "1", exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: "Save as dataset", exact: true }).click();
  await page.getByLabel("Name for the new dataset").fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const line = results.getByText(`Saved as ${name}.`);
  await expect(line).toBeVisible({ timeout: 60_000 });
  await page.setViewportSize({ width: 390, height: 700 });
  await expect.poll(() => cut(line.locator("xpath=.."))).toBeLessThanOrEqual(0);
});

test("the card that deletes a connection holds its button, whatever the connection is called", async ({ page }) => {
  const connection = {
    id: "c-long", name: WORD, host: "db.example", port: 5432, database: "traffic", username: "reader", ssl: true, sslVerify: false,
    createdAt: "2026-08-01T08:00:00.000Z", status: "connected", lastCheckedAt: "2026-08-31T08:00:00.000Z", lastCheckError: null,
    serverVersion: "PostgreSQL 16.4", postgisVersion: "3.4.2",
  };
  await page.route("**/api/connections/postgis**", (route) => {
    const { pathname } = new URL(route.request().url());
    const body = pathname.endsWith("/snapshots") ? { snapshots: [] } : pathname.endsWith("/tables") ? { tables: [] } : pathname.endsWith(connection.id) ? connection : [connection];
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/connections/${connection.id}`);
    const button = page.getByRole("button", { name: `Delete ${WORD}` });
    await expect(button).toBeVisible();
    expect(await over(page, button, button.locator("xpath=ancestor::section[1]")), `at ${width}`).toEqual([0, 0]);
  }
});

test("the other project of a dataset ends with an ellipsis on its card", async ({ page }) => {
  await page.goto("/maps");
  const table = `long_names_${run}`;
  await seedCsv(page, table, "name,lng,lat\nBuoy,7.10,53.52\n");
  const here = await post(page, "/api/projects", { name: `Here ${run}` });
  const other = await post(page, "/api/projects", { name: `Other ${run} ${WORD}`.slice(0, 118) });
  const tables = (await (await page.request.get("/api/tables")).json()) as { id: string; name: string }[];
  const id = tables.find((one) => one.name === table)!.id;
  for (const project of [here, other]) {
    const answer = await page.request.patch(`/api/projects/${project.id}/members`, { data: { addTables: [id] } });
    expect(answer.ok(), await answer.text()).toBe(true);
  }
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/projects/${here.id}`);
    const tag = page.locator("[data-also-in]");
    await expect(tag).toBeVisible();
    const words = tag.locator("span").first();
    expect(await over(page, tag, tag.locator("xpath=ancestor::*[@data-sec-card][1]")), `at ${width}`).toEqual([0, 0]);
    // It is cut inside its own box, where an ellipsis is drawn.
    expect(await cut(words)).toBeGreaterThan(0);
    expect(await words.evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
  }
});
