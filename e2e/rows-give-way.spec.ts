// Rows in a small window give way before they cut a word: the path over an open
// workflow, the head of a project, the cards of the lists, and the box of a
// cell size. And the results band of a workflow leaves a node's panel its room.
import { test, expect, type Browser, type Page } from "@playwright/test";
import { phone } from "./small-screen-support";
import { addLayer, createMap, seedCsv } from "./support";

const PROJECT = "Cycling and safety in Vale Novo", LONG = "Cycling and safety in Vale Novo and in the villages along the river, 2021 to 2025", WORKFLOW = "Collisions per district and year";
let at: { project: string; long: string; workflow: string; loose: string; map: string };

const open = (browser: Browser, baseURL: string, width: number, height: number) =>
  phone(browser, baseURL, { width, height }, { storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

async function send<T>(page: Page, method: string, path: string, body: unknown): Promise<T> {
  return page.evaluate(async ({ method, path, body }) => {
    const answer = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!answer.ok) throw new Error(`${method} ${path} ${answer.status}: ${await answer.text()}`);
    return answer.json();
  }, { method, path, body }) as Promise<T>;
}

/** Whether an element's words are shown whole, and where it stands. */
const read = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
  const { left, top, right, bottom, width } = el.getBoundingClientRect();
  return { whole: el.scrollWidth <= el.clientWidth + 1, left, top, right, bottom, width };
});

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const { context, page } = await open(browser, baseURL!, 1280, 800);
  await page.goto("/maps");
  const table = `rows_${Date.now().toString(36)}`;
  await seedCsv(page, table, `station,riders,lon,lat\n${Array.from({ length: 60 }, (_, i) => `Station ${i},${i * 10},${(-8.7 + ((i * 0.618) % 1) * 0.1).toFixed(5)},${(38.5 + ((i * 0.381) % 1) * 0.05).toFixed(5)}`).join("\n")}\n`);
  const project = (await send<{ id: string }>(page, "POST", "/api/projects", { name: PROJECT, note: "Counting stations and lanes, for the yearly report." })).id;
  const long = (await send<{ id: string }>(page, "POST", "/api/projects", { name: LONG })).id;
  const workflow = (await send<{ recipe: { id: string; editRevision: number } }>(page, "POST", "/api/recipes", { name: WORKFLOW, projectId: project })).recipe.id;
  const loose = (await send<{ recipe: { id: string } }>(page, "POST", "/api/recipes", { name: WORKFLOW })).recipe.id;
  const map = await createMap(page, "Counters by lane");
  await addLayer(page, map, "Counters", `SELECT * FROM ${table}`);
  at = { project, long, workflow, loose, map };
  await context.close();
});

test("the path over a workflow is cut before the workflow's own name", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL!, 1024, 700);
  await page.goto(`/workflows/${at.workflow}`);
  const path = page.getByRole("navigation", { name: "Breadcrumb" });
  const name = path.getByText(WORKFLOW, { exact: true });
  await expect(name).toBeVisible({ timeout: 30_000 });
  await expect(path.getByRole("link", { name: PROJECT })).toBeVisible();
  const whole = (el: Element) => el.scrollWidth <= el.clientWidth + 1;
  await expect.poll(() => name.evaluate(whole)).toBe(true);
  expect(await path.getByRole("link", { name: "Workflows" }).evaluate(whole)).toBe(true);
  await expect(page.locator('[title="This instance"]')).toBeHidden();
  // What has left takes the stroke behind it along.
  const shown = () => path.innerText().then((words) => words.replace(/\s+/g, " ").trim());
  await page.setViewportSize({ width: 860, height: 700 });
  await expect.poll(shown).toMatch(new RegExp(`^[^/]+ / ${WORKFLOW}$`));
  await page.setViewportSize({ width: 700, height: 700 });
  await expect.poll(shown).toBe(WORKFLOW);
  await page.goto(`/workflows/${at.loose}`);
  await page.setViewportSize({ width: 860, height: 700 });
  await expect.poll(shown).toBe(WORKFLOW);
  await context.close();
});

for (const [width, menu, under] of [[768, false, true], [899, false, true], [900, false, true], [960, false, false], [1023, false, false], [1024, false, false], [900, true, true], [1024, true, true], [1180, true, false]] as const) {
  test(`a project's name is whole at ${width}${menu ? " beside an open side menu" : ""}, its buttons ${under ? "under" : "beside"} it`, async ({ browser, baseURL }) => {
    const { context, page } = await open(browser, baseURL!, width, 800);
    for (const [project, title] of [[at.project, PROJECT], [at.long, LONG]] as const) {
      await page.goto(`/projects/${project}`);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible({ timeout: 30_000 });
      // As the choice in Settings writes it on the page.
      if (menu) await page.evaluate(() => document.documentElement.setAttribute("data-look-rail", "open"));
      const add = page.getByRole("button", { name: "Add items" }), more = page.getByRole("button", { name: "More" });
      await expect(add).toBeVisible();
      await expect.poll(async () => {
        const name = await read(page, "main h1"), button = (await add.boundingBox())!;
        return [name.whole, button.y >= name.bottom ? "under" : button.x >= name.right - 1 ? "beside" : "over it"];
        // One with nothing in it has no Export, and more room for its name.
      }).toEqual([true, title === PROJECT ? (under ? "under" : "beside") : expect.stringMatching(/under|beside/)]);
      const last = (await more.boundingBox())!;
      expect(last.x + last.width).toBeLessThanOrEqual(width);
      // The facts wrap too, each of them whole and none behind a stroke or a dot.
      for (const fact of await page.locator("[data-facts] > *").all()) expect(await fact.evaluate((el) => [el.firstElementChild!.hasAttribute("data-fact"), el.scrollWidth <= el.clientWidth + 1])).toEqual([true, true]);
    }
    await context.close();
  });
}

for (const [width, many] of [[768, 2], [1024, 3], [1440, 4]] as const) {
  test(`the cards of every list fill a page ${width} wide, ${many} in a row`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const { context, page } = await open(browser, baseURL!, width, 900);
    for (const list of ["maps", "projects", "workflows", "templates", "data"]) {
      await page.goto(`/${list}`);
      // The first grid of cards that is drawn, whatever the list calls it.
      const measured = () => page.evaluate(() => {
        const grid = [...document.querySelectorAll<HTMLElement>('main [class*="grid" i]')].find((el) => el.children.length > 0 && el.clientWidth > 0 && getComputedStyle(el).display === "grid");
        if (!grid) return null;
        const style = getComputedStyle(grid);
        return { columns: style.gridTemplateColumns.split(" ").map(parseFloat), room: grid.clientWidth, gap: parseFloat(style.columnGap) };
      });
      await expect.poll(measured, { message: list, timeout: 30_000 }).not.toBeNull();
      const { columns, room, gap } = (await measured())!;
      expect(columns, list).toHaveLength(many);
      for (const column of columns) { expect(column, list).toBeGreaterThan(284); expect(column, list).toBeLessThanOrEqual(380); }
      expect(Math.abs(columns.reduce((sum, column) => sum + column, gap * (many - 1)) - room), list).toBeLessThan(1.5);
    }
    await context.close();
  });
}

test("the box of a cell size shows its unit", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL!, 1440, 900);
  await page.goto(`/maps/${at.map}`);
  await expect(page.locator(".maplibregl-canvas").first()).toBeVisible({ timeout: 60_000 });
  await page.getByText("60 features").first().click();
  await page.getByRole("radio", { name: "Grid", exact: true }).or(page.getByRole("button", { name: "Grid", exact: true })).first().click();
  await expect(page.getByText(/\d cells$/).first()).toBeVisible({ timeout: 30_000 });
  // The layer is a grid on the server too, or its size would not be taken yet.
  await expect.poll(() => page.evaluate(async (id) => JSON.stringify(await (await fetch(`/api/maps/${id}`)).json()), at.map)).toContain("cellKm");
  const box = page.getByLabel("Cell size value");
  await box.fill("4.87 km");
  await box.press("Enter");
  await expect(box).toHaveValue("4.87 km");
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await context.close();
});

test("the results band stops where a node's panel still has its fields", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL!, 1280, 720);
  await page.goto(`/workflows/${at.workflow}`);
  const handle = page.locator("[data-band-separator]");
  await expect(handle).toBeVisible({ timeout: 30_000 });
  const from = (await handle.boundingBox())!, bar = (await page.locator("header").first().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, 70, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await handle.boundingBox())!.y - bar.y - bar.height)).toBe(240);
  await context.close();
});
