// Rows in a small window give way before they cut a word: the path over an open
// workflow, the head of a project, the cards of the lists, and the box of a
// cell size. And the results band of a workflow leaves a node's panel its room.
import { test, expect, type Browser, type Page } from "@playwright/test";
import { phone } from "./small-screen-support";
import { addLayer, createMap, seedCsv } from "./support";

const PROJECT = "Cycling and safety in Vale Novo", SHORT = "Berlin cycling safety", LONG = "Cycling and safety in Vale Novo and in the villages along the river, 2021 to 2025", WORKFLOW = "Collisions per district and year";
let at: { project: string; long: string; full: string; workflow: string; loose: string; map: string };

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
  const dataset = (await seedCsv(page, table, `station,riders,lon,lat\n${Array.from({ length: 60 }, (_, i) => `Station ${i},${i * 10},${(-8.7 + ((i * 0.618) % 1) * 0.1).toFixed(5)},${(38.5 + ((i * 0.381) % 1) * 0.05).toFixed(5)}`).join("\n")}\n`)) as { name: string; id: string };
  const project = (await send<{ id: string }>(page, "POST", "/api/projects", { name: PROJECT, note: "Counting stations and lanes, for the yearly report." })).id;
  const long = (await send<{ id: string }>(page, "POST", "/api/projects", { name: LONG })).id;
  const workflow = (await send<{ recipe: { id: string; editRevision: number } }>(page, "POST", "/api/recipes", { name: WORKFLOW, projectId: project })).recipe.id;
  const loose = (await send<{ recipe: { id: string } }>(page, "POST", "/api/recipes", { name: WORKFLOW })).recipe.id;
  const map = await createMap(page, "Counters by lane");
  await addLayer(page, map, "Counters", `SELECT * FROM ${table}`);
  // One with something of each kind, and a dataset that is in another too.
  const full = (await send<{ id: string }>(page, "POST", "/api/projects", { name: "Counting stations of the harbour" })).id;
  await send(page, "POST", "/api/recipes", { name: "Stations beside a lane, by district", projectId: full });
  await send(page, "POST", "/api/maps", { name: "Counting stations by lane and year", projectId: full });
  for (const id of [full, project]) await send(page, "PATCH", `/api/projects/${id}/members`, { addTables: [dataset.id] });
  // And tables in one project each, and one in none.
  await seedCsv(page, `${table}_of_none`, "station,lon,lat\nOne,-8.7,38.5\n");
  for (const [i, name] of [PROJECT, SHORT, LONG].entries()) {
    const own = (await seedCsv(page, `${table}_of_one_${i}`, "station,lon,lat\nOne,-8.7,38.5\n")) as { name: string; id: string };
    const id = name === PROJECT ? project : name === LONG ? long : (await send<{ id: string }>(page, "POST", "/api/projects", { name })).id;
    await send(page, "PATCH", `/api/projects/${id}/members`, { addTables: [own.id] });
  }
  // A second project of the same name: both show a number then.
  await send(page, "POST", "/api/projects", { name: PROJECT });
  at = { project, long, full, workflow, loose, map };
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
  // In a narrower window a workflow is a list, with a row of its own at the top.
  await page.setViewportSize({ width: 760, height: 700 });
  await expect.poll(shown).toBe(WORKFLOW);
  await page.goto(`/workflows/${at.loose}`);
  await page.setViewportSize({ width: 860, height: 700 });
  await expect.poll(shown).toBe(WORKFLOW);
  await context.close();
});

test("a workflow's own name is cut after its project's, however long both are", async ({ browser, baseURL }) => {
  const { context, page } = await open(browser, baseURL!, 1440, 800);
  await page.goto("/workflows");
  const name = `${LONG}, by district and month`;
  const { recipe } = await send<{ recipe: { id: string } }>(page, "POST", "/api/recipes", { name, projectId: at.long });
  await page.goto(`/workflows/${recipe.id}`);
  const path = page.getByRole("navigation", { name: "Breadcrumb" }), wide = async (words: string) => (await path.getByText(words, { exact: true }).boundingBox())!.width;
  await expect(path.getByText(name, { exact: true })).toBeVisible({ timeout: 30_000 });
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(async () => (await wide(name)) > 3 * (await wide(LONG)), { message: `${width} wide` }).toBe(true);
  }
  await context.close();
});

// Add items, New, Export project, Share and More are 518 wide together, and the name keeps 320 beside them.
for (const [width, menu, under] of [[768, false, true], [899, false, true], [900, false, true], [960, false, true], [1024, false, true], [1040, false, false], [1100, false, false], [900, true, true], [1024, true, true], [1180, true, true], [1280, true, false]] as const) {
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
    for (const list of ["maps", "projects", "workflows", "templates", "data", `projects/${at.full}`]) {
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

for (const [width, height, touch] of [[390, 844, true], [768, 1024, false], [1024, 768, false], [1280, 800, false]] as const) {
  test(`a list drawn in rows shows every name at ${width}${touch ? " under a finger" : ""}`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const { context, page } = await phone(browser, baseURL!, { width, height }, { storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL!).origin }, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1 });
    // The choice of rows stays on this page and is not kept for the account.
    await page.route("**/api/settings", (route) => (route.request().method() === "GET" ? route.fallback() : route.fulfill({ json: {} })));
    for (const list of ["", "maps", "projects", "workflows", `projects/${at.full}`]) {
      await page.goto(`/${list}`);
      if (list) await page.getByRole("button", { name: "List view" }).click();
      const read = () => page.evaluate(() => {
        const seen = (el: Element) => { for (let up: Element | null = el; up; up = up.parentElement) { const { opacity, visibility } = getComputedStyle(up); if (opacity === "0" || visibility === "hidden") return false; } return el.getClientRects().length > 0; };
        return [...document.querySelectorAll('main [class*="listRow"]:is(button), main [data-recent-row]')].map((row) => {
          const name = row.querySelector('[data-recent-name], [class*="rowName"], [class*="datasetName"]')!, box = name.getBoundingClientRect();
          const near = row.parentElement!.children.length === 2 ? row.parentElement! : row;
          const over = [...near.querySelectorAll("*")].filter((el) => (el.matches("svg") || (el.children.length === 0 && !el.closest("svg"))) && !name.contains(el) && !el.contains(name) && seen(el)).filter((el) => {
            const other = el.getBoundingClientRect();
            return Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1 && Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1;
          });
          return { name: name.textContent, readable: name.scrollWidth <= name.clientWidth + 1 || box.width >= 120, over: over.map((el) => el.textContent || el.tagName) };
        });
      });
      await expect.poll(async () => (await read()).length, { message: list, timeout: 30_000 }).toBeGreaterThan(0);
      for (const row of await read()) expect.soft(row, `/${list}`).toEqual({ ...row, readable: true, over: [] });
    }
    await context.close();
  });
}

for (const [width, touch] of [[1440, false], [1280, false], [1024, false], [768, false], [390, true]] as const) {
  test(`one long name leaves the buttons of every dataset in view at ${width}${touch ? " under a finger" : ""}`, async ({ browser, baseURL }) => {
    const { context, page } = await phone(browser, baseURL!, { width, height: 900 }, { storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL!).origin }, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1 });
    await page.route("**/api/settings", (route) => (route.request().method() === "GET" ? route.fallback() : route.fulfill({ json: {} })));
    await page.goto("/data");
    const long = "counting_stations_of_the_harbour_and_of_the_villages_along_the_river";
    if ((await page.evaluate(async (name) => (await fetch(`/api/tables/${name}`)).status, long)) === 404) await seedCsv(page, long, "station,lon,lat\nOne,-8.7,38.5\n");
    await page.reload();
    await page.getByRole("button", { name: "List view" }).click();
    const rows = page.locator("[data-table-row]");
    await expect(rows.filter({ hasText: long })).toBeVisible({ timeout: 30_000 });
    // All at once: what a workflow made folds into one row when the page has
    // read the workflows.
    const read = await rows.evaluateAll((all) => all.map((el) => {
      const cell = el.querySelector("td")!, words = cell.querySelector("[title]")!, card = el.closest("table")!.parentElement!.getBoundingClientRect();
      return {
        name: words.textContent, seen: words.scrollWidth <= words.clientWidth + 1 || words.getBoundingClientRect().width >= 120, card: [card.left, card.right],
        buttons: [...el.querySelectorAll("td:last-child button")].map((button) => { const { left, right, width, height } = button.getBoundingClientRect(); return [left, right, Math.round(width), Math.round(height)]; }),
      };
    }));
    for (const { name, seen, buttons, card } of read) {
      expect.soft(seen, name!).toBe(true);
      expect(buttons.length, name!).toBeGreaterThan(2);
      for (const [left, right, wide, high] of buttons) {
        expect.soft(left, name!).toBeGreaterThanOrEqual(card[0]);
        expect.soft(right, name!).toBeLessThanOrEqual(card[1]);
        if (touch) expect.soft(wide >= 36 && high >= 34, `${name}: a button of ${wide} × ${high} is large enough for a finger`).toBe(true);
      }
    }
    await context.close();
  });
}

/** A list's page in rows, with the side menu as the choice in Settings has it. */
async function rowsOf(browser: Browser, baseURL: string, list: string, width: number, menu: "icons" | "open", touch = false) {
  const { context, page } = await phone(browser, baseURL, { width, height: 900 }, { storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL).origin }, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1 });
  await page.route("**/api/settings", (route) => (route.request().method() === "GET" ? route.fallback() : route.fulfill({ json: {} })));
  await page.goto(`/${list}`);
  await page.evaluate((menu) => document.documentElement.setAttribute("data-look-rail", menu), menu);
  await page.getByRole("button", { name: "List view" }).click();
  return { context, page };
}
/** The words of these elements, and whether all of each is in sight: neither
 * cut at its side nor under its last line. */
const wordsIn = (page: Page, selector: string) => page.locator(selector).evaluateAll((all) => all.map((el) => {
  const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
  if (!words) return { text: "", whole: true };
  const range = document.createRange();
  range.selectNodeContents(words);
  const said = range.getBoundingClientRect(), box = words.parentElement!.getBoundingClientRect();
  return { text: words.textContent!, whole: said.width > 0 && said.right <= box.right + 1 && said.bottom <= box.bottom + 1 };
}));

for (const [width, menu] of [[1280, "icons"], [1366, "icons"], [1440, "icons"], [1440, "open"], [1536, "open"], [1600, "open"]] as const) {
  test(`the list of the tables names the project of each whole at ${width}, the side menu ${menu === "open" ? "open" : "as icons"}`, async ({ browser, baseURL }) => {
    const { context, page } = await rowsOf(browser, baseURL!, "data", width, menu);
    const cells = "[data-table-row] > td:nth-child(6)";
    await expect(page.locator(cells).filter({ hasText: SHORT }).first()).toBeVisible({ timeout: 30_000 });
    for (const project of [SHORT, PROJECT, "not in a project"]) {
      const said = (await wordsIn(page, cells)).filter(({ text }) => text === project);
      expect(said.length, project).toBeGreaterThan(0);
      expect(said.every(({ whole }) => whole), `${project} is whole`).toBe(true);
    }
    // No row is wider for it than its card, with its buttons at the end.
    const ends = await page.locator("[data-table-row]").evaluateAll((all) => all.map((row) => {
      const last = [...row.querySelectorAll("td:last-child button")].at(-1)!.getBoundingClientRect();
      return row.closest("table")!.parentElement!.getBoundingClientRect().right - last.right;
    }));
    expect(Math.min(...ends)).toBeGreaterThanOrEqual(0);
    await context.close();
  });
}

for (const [width, menu, sorted] of [[1280, "icons", false], [1440, "open", false], [1600, "open", false], [1280, "open", true], [1366, "open", true], [1440, "open", true], [1024, "icons", true], [900, "icons", true], [768, "icons", true], [700, "icons", true], [390, "icons", true]] as const) {
  test(`the list of the projects says how large each is at ${width}, the side menu ${menu === "open" ? "open" : "as icons"}${sorted ? ", the largest first" : ""}`, async ({ browser, baseURL }) => {
    const { context, page } = await rowsOf(browser, baseURL!, "projects", width, menu, width < 480);
    await expect(page.locator("[data-row-name]").filter({ hasText: SHORT }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-row-name]").filter({ hasText: /No\. \d/ }).first(), "the number of one of two").toBeVisible();
    if (sorted) await page.getByLabel("Sort projects").selectOption("largest");
    const sizes = await page.locator("[data-size-cell]").evaluateAll((all) => all.filter((cell) => cell.textContent).map((cell) => ({ text: cell.textContent, seen: cell.getClientRects().length > 0 })));
    expect(sizes.length).toBeGreaterThan(2);
    expect.soft(sizes.filter(({ seen }) => !seen)).toEqual([]);
    // Beside names one can read whole.
    for (const project of [SHORT, PROJECT]) {
      const said = (await wordsIn(page, "[data-row-name]")).filter(({ text }) => text === project);
      expect(said.length, project).toBeGreaterThan(0);
      expect.soft(said.every(({ whole }) => whole), `${project} is whole`).toBe(true);
    }
    // And over nothing else of its row.
    const over = await page.locator("[data-size-cell]").evaluateAll((all) => all.flatMap((cell) => {
      const box = cell.getBoundingClientRect(), row = cell.closest("button")!.parentElement!;
      return [...row.querySelectorAll("button svg, span")].filter((el) => !el.contains(cell) && !cell.contains(el) && el.getClientRects().length > 0 && (el.children.length === 0)).filter((el) => {
        // Where its words are seen: its box may go on to the end of the line,
        // and words past the second line are not drawn.
        const words = document.createRange();
        words.selectNodeContents(el);
        const own = el.getBoundingClientRect(), said = el.textContent ? words.getBoundingClientRect() : own;
        const other = { left: Math.max(own.left, said.left), right: Math.min(own.right, said.right), top: Math.max(own.top, said.top), bottom: Math.min(own.bottom, said.bottom) };
        return Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1 && Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1;
      }).map((el) => el.textContent || el.tagName);
    }));
    expect(over).toEqual([]);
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
  // Every button of the canvas stands above it, and none on another.
  const buttons = await page.locator("[data-canvas-stage] button").evaluateAll((all) => all.map((el) => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { name: el.getAttribute("aria-label"), left, top, right, bottom }; }));
  expect(buttons).toHaveLength(8);
  const top = (await handle.boundingBox())!.y;
  for (const [i, one] of buttons.entries()) {
    expect(one.bottom, one.name!).toBeLessThanOrEqual(top);
    for (const other of buttons.slice(i + 1)) expect(one.right <= other.left || other.right <= one.left || one.bottom <= other.top || other.bottom <= one.top, `${one.name} and ${other.name}`).toBe(true);
  }
  await context.close();
});
