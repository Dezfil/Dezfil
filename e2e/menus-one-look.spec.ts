// Every menu of the app, opened from its own button and read off the running
// page: one sheet, one row and one line, whichever screen it opens on. The
// expected numbers are written out below; the colours are the page's own
// tones, resolved beside the menu they are read against.
//
// What it holds:
//
// - The fourteen menus compute one fill, edge, corner, inside space and
//   shadow; their rows one padding, corner, label and description, the
//   description under the label; the row under the pointer and the row the
//   keys stand on are green; every line is the divider tone.
// - Where a menu deletes something, Delete is last, red, with the trash, and
//   stands after one line; a project one can only leave shows no line.
// - A tick stands on the chosen row alone, whole and seen, beside a name too
//   long for its row too.
// - The two menus of the SQL page and the assistant's are opened, walked,
//   chosen from and closed with keys alone, what is chosen happens, and the
//   focus comes back, and stays on Download from the choice to the file. In
//   the map search and the workflow input picker the typing stays in the box
//   while the list is open, a press on a row that cannot be chosen included.
// - A menu that asks again, or unfolds more rows, keeps the focus in it: on
//   the first of the new rows, and back on the row that asked after Cancel. A
//   key held down asks once and does not confirm.
// - A menu closes when the focus goes elsewhere, its button hands the arrows
//   on to its rows, and Enter on a row opens nothing behind the menu.
// - The sheet reads the menu's surface under each look and theme; on a
//   published map it is solid and casts its shadow; forced colours show its
//   edge and its lit row, in a list whose focus stays in the text box too;
//   less transparency makes it solid.
// - The menu of a dataset's card in the last row stands whole in the window.
//
// The connections and the assistant's models are answered at the browser's
// edge, so no database and no provider is needed. Run against a fresh
// scratch instance.
import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { readThenWriteBrowserSetup } from "./edit-basis";
import { setLook } from "./look-evidence";
import { closeAll, createProject, invitePerson, runTag, share, type Person } from "./sharing-support";
import { colour, layers, sameColour } from "./surface-reads";
import { addLayer, createMap, patchMap, publishMap, routeHouse, seedCsv } from "./support";

const tag = runTag();
const points = `menus_${tag}`;
const flat = `menus_flat_${tag}`;
const shared = `Shared survey ${tag}`;
const own = `Own survey ${tag}`;

interface World { mapId: string; token: string; ownId: string; sharedId: string; workflowId: string; admin: string }
let world: World;
let bo: Person;

const CONNECTION = {
  id: "c-city", name: "City warehouse", host: "db.example.test", port: 5432, database: "city", username: "reader", ssl: true, sslVerify: true,
  createdAt: "2026-07-01T08:00:00.000Z", status: "connected", lastCheckedAt: "2026-08-01T10:00:00.000Z", lastCheckError: null,
  serverVersion: "PostgreSQL 16.4", postgisVersion: "3.4.2",
};
const levels = (...values: string[]) => ["default", ...values].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }));
const MODELS = [
  { id: "model-one", name: "One", efforts: levels("low", "high") },
  { id: "model-two", name: "Two", efforts: levels("low") },
];

/** The answers this file gives in place of a database and a provider. */
async function route(context: BrowserContext): Promise<void> {
  await routeHouse(context, {
    basemapStyleStub: true,
    handler: async (asked) => {
      const { pathname } = new URL(asked.request().url());
      const answer = pathname === "/api/connections/postgis" ? [CONNECTION]
        : pathname === "/api/connections/postgis/c-city/snapshots" ? { snapshots: [] }
        : pathname === "/api/assistant" ? {
          enabled: true, provider: "openai", model: "model-one", models: MODELS, catalogue: null, stepBudget: 8, autoCheck: false,
          payer: { kind: "instance", provider: "openai" }, instanceKey: true,
        } : null;
      if (answer === null || asked.request().method() !== "GET") return false;
      await asked.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
      return true;
    },
  });
}

async function send(page: Page, method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  return page.evaluate(async ({ method, path, body }) => {
    const response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return response.json();
  }, { method, path, body });
}

test.beforeAll(async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const context = await browser.newContext({ baseURL, storageState: ".claude/browser-auth.json", extraHTTPHeaders: { origin: new URL(baseURL!).origin } });
  await route(context);
  const page = await context.newPage();
  await page.goto("/maps");
  const rows = Array.from({ length: 12 }, (_, i) => `Tram ${i},${["bus", "tram", "rail"][i % 3]},${13.3 + i * 0.02},${52.45 + i * 0.01}`);
  await seedCsv(page, points, `name,kind,lon,lat\n${rows.join("\n")}\n`);
  await seedCsv(page, flat, "name,value\na,1\nb,2\n");
  const mapId = await createMap(page, `Menus map ${tag}`);
  const layerId = await addLayer(page, mapId, "Tram stops", `SELECT * FROM ${points}`);
  await patchMap(page, mapId, {
    widgets: [{ id: "w-kind", type: "category", layerId, title: "Kind", field: "kind", agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }],
  });
  const token = await publishMap(page, mapId);
  const admin = { api: context.request, ...(await (await context.request.get("/api/account")).json()).account } as Person;
  bo = await invitePerson(browser, context.request, baseURL!, "Bo", tag);
  const ownId = await createProject(admin, own);
  await share(admin, ownId, bo, "editor");
  const sharedId = await createProject(bo, shared);
  await share(bo, sharedId, admin, "viewer");
  const workflowId = ((await send(page, "POST", "/api/recipes", { name: `Menus workflow ${tag}` })).recipe as { id: string }).id;
  const step = await readThenWriteBrowserSetup(page, `/api/recipes/${workflowId}`, () => ({
    method: "POST", path: `/api/recipes/${workflowId}/steps`, body: { operation: "buffer", parameters: { input: points, distance: 100, name: `${points}_ring` } },
  }));
  expect(step.status, JSON.stringify(step.json)).toBeLessThan(300);
  world = { mapId, token, ownId, sharedId, workflowId, admin: admin.name };
  await context.close();
});
test.afterAll(async () => { await closeAll([bo]); });
test.beforeEach(async ({ context }) => { await route(context); });

/* ---- the fourteen, each with the way to it ---- */

interface Menu {
  name: string;
  /** The page it stands on, brought to where its button can be pressed. */
  visit: (page: Page) => Promise<void>;
  /** The button it opens from; the field, for a list that answers typing. */
  from: (page: Page) => Locator;
  /** The open sheet. */
  sheet: (page: Page) => Locator;
  /** Typed into the field, for a list that opens on typing. */
  type?: string;
  /** Words of one row's description. */
  description?: string;
  /** Rows whose look is their own in part, by their words: the label's size
   * and weight, or its ink, written out, with why. */
  apart?: { rows: RegExp; label?: string; ink?: string; why: string };
  /** Rows whose label is in the code face, by their words. */
  code?: RegExp;
}

const menu = (name: string | RegExp) => (page: Page) => page.getByRole("menu", { name, exact: typeof name === "string" });
/** The Data page at rest. The datasets are drawn before the workflows have
 * answered; their folders then take places among the cards, and a menu that
 * is open by then loses its button to another place, or closes. */
const dataPage = (page: Page) => page.goto("/data", { waitUntil: "networkidle" });
const builder = async (page: Page) => {
  await page.goto(`/maps/${world.mapId}`);
  await expect(page.locator("[data-widget-card]").first()).toBeVisible({ timeout: 30_000 });
};
const sql = async (page: Page) => {
  await page.goto("/sql");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(`SELECT name FROM ${points}`);
  await page.getByRole("button", { name: "Run query" }).click();
  await expect(page.getByRole("button", { name: "Download", exact: true })).toBeVisible({ timeout: 20_000 });
};
const picker = (page: Page) => page.locator("[data-node-panel]").getByRole("combobox", { name: "Features to buffer" });

const MENUS: Menu[] = [
  {
    name: "Dataset Export", description: "Every column, exactly as it is here",
    visit: async (page) => { await dataPage(page); await page.getByRole("button", { name: `Export ${points}`, exact: true }).scrollIntoViewIfNeeded(); },
    from: (page) => page.getByRole("button", { name: `Export ${points}`, exact: true }), sheet: menu(`Export ${points}`),
  },
  { name: "Builder Export", description: "A layer's result as a file", visit: builder, from: (page) => page.locator("[data-export-menu] > button"), sheet: menu("Export") },
  {
    name: "Project", visit: async (page) => { await page.goto(`/projects/${world.ownId}`); },
    from: (page) => page.getByRole("button", { name: "More", exact: true }), sheet: menu("Project actions"),
  },
  {
    name: "Connection", visit: async (page) => { await page.goto("/connections"); },
    from: (page) => page.getByRole("button", { name: "More actions for City warehouse" }), sheet: menu("Actions for City warehouse"),
  },
  { name: "Layer", visit: builder, from: (page) => page.getByRole("button", { name: "Layer menu", exact: true }), sheet: menu(/^Layer menu for/) },
  { name: "Widget", visit: builder, from: (page) => page.getByRole("button", { name: "Widget menu", exact: true }), sheet: menu("Widget menu") },
  {
    name: "Widget row",
    visit: async (page) => {
      await builder(page);
      await page.getByRole("tab", { name: "Widgets", exact: true }).click();
    },
    from: (page) => page.getByRole("button", { name: "Widget menu for Kind", exact: true }), sheet: menu("Widget menu for Kind"),
  },
  {
    name: "Project filter", visit: async (page) => { await page.goto("/maps"); },
    from: (page) => page.getByRole("button", { name: "Filter by project", exact: true }), sheet: menu("Filter by project"),
    apart: { rows: /^All projects/, label: "13px 600", why: "the picked row is bold, on green" },
  },
  {
    name: "Role in Share",
    visit: async (page) => {
      await page.goto(`/projects/${world.ownId}`);
      await page.getByRole("button", { name: "Share", exact: true }).click();
    },
    from: (page) => page.getByRole("button", { name: `${bo.name}, Editor` }), sheet: (page) => page.getByRole("menu", { name: `${bo.name}'s role` }),
  },
  {
    name: "Assistant's model", description: "model-one",
    visit: async (page) => {
      await builder(page);
      await page.locator("header").getByRole("button", { name: "Open assistant" }).click();
    },
    from: (page) => page.locator("[data-model-picker]"), sheet: (page) => page.locator("[data-model-menu]"),
  },
  { name: "SQL snippets", description: "", visit: sql, from: (page) => page.getByRole("button", { name: "Snippets", exact: true }), sheet: menu("Snippets") },
  {
    name: "SQL results, Download", description: "Every column, geometry as WKT", visit: sql,
    from: (page) => page.getByRole("button", { name: "Download", exact: true }), sheet: menu("Download format"),
  },
  {
    name: "Map search", type: "tram", visit: builder,
    from: (page) => page.getByRole("combobox", { name: "Search this map and places" }), sheet: (page) => page.locator("#search-results").locator(".."),
  },
  {
    name: "Workflow input picker", description: "holds no geometry",
    visit: async (page) => {
      await page.goto(`/workflows/${world.workflowId}`);
      await page.locator(`[data-node][data-name="${points}_ring"] [data-v]`).first().click();
      await expect(picker(page)).toBeEnabled();
    },
    from: picker, sheet: (page) => page.locator("[data-picker-pop]"),
    apart: { rows: /^not set/, ink: "var(--fg-muted)", why: "no source is said in muted words" },
    code: /^(?!not set)/,
  },
];
const named = (name: string) => MENUS.find((one) => one.name === name)!;

/** Opened the way a pointer or a keyboard opens it. */
async function open(page: Page, one: Menu, by: "pointer" | "keys" = "pointer"): Promise<Locator> {
  const from = one.from(page);
  if (one.type) { await from.fill(""); await from.fill(one.type); }
  else if (by === "keys") { await from.focus(); await page.keyboard.press("Enter"); }
  else await from.click();
  const sheet = one.sheet(page);
  await expect(sheet).toBeVisible();
  // The project filter can be pressed before its page has the projects.
  await expect(sheet.locator(ROWS).first()).toBeVisible();
  // A sheet that rises into place is read at rest.
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  return sheet;
}

/* ---- what the page draws ---- */

const ROWS = '[role="menuitem"], [role="menuitemradio"], [role="option"]';

const drawn = (sheet: Locator) => sheet.evaluate((el) => {
  const s = getComputedStyle(el);
  return { fill: s.backgroundColor, blur: s.backdropFilter, edge: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, corner: s.borderTopLeftRadius, inside: s.padding, shadow: s.boxShadow };
});

/** A tone of the page as the menu's own place resolves it. */
const tone = (sheet: Locator, value: string) => sheet.evaluate((el, value) => {
  const probe = document.createElement("i");
  probe.style.cssText = `position:absolute;background:${value}`;
  el.append(probe);
  const out = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return out;
}, value);

/** Each row as it stands: its box, and its label by the first words in it. */
const rowsOf = (sheet: Locator) => sheet.locator(ROWS).evaluateAll((rows) => rows.map((row) => {
  const s = getComputedStyle(row);
  const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, (n) => (n.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)).nextNode()!;
  const label = getComputedStyle(words.parentElement!);
  return {
    words: row.textContent!.replace(/\s+/g, " ").trim(), padding: s.padding, corner: s.borderTopLeftRadius, ground: s.backgroundColor,
    label: `${label.fontSize} ${label.fontWeight}`, face: label.fontFamily, ink: label.color, held: row.getAttribute("aria-disabled") === "true" || (row as HTMLButtonElement).disabled === true,
    danger: row.hasAttribute("data-danger"), icon: row.querySelector("svg") !== null, height: row.getBoundingClientRect().height,
  };
}));

/** The words of every row whose tick is seen: drawn, whole inside its row, and with nothing over it or cutting it. */
const tickedIn = (sheet: Locator) => sheet.locator(ROWS).evaluateAll((rows) => rows.filter((row) => {
  const tick = [...row.querySelectorAll("path")].find((path) => path.getAttribute("d") === "M20 6L9 17l-5-5")?.closest("svg");
  if (!tick || getComputedStyle(tick).visibility !== "visible") return false;
  row.scrollIntoView({ block: "nearest" });
  const box = tick.getBoundingClientRect(), around = row.getBoundingClientRect();
  const over = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return box.width >= 10 && box.left >= around.left && box.right <= around.right && over !== null && tick.parentElement!.contains(over);
}).map((row) => row.textContent!.replace(/\s+/g, " ").trim()));

/** The lines of a sheet: an edge above or below something that is no part of a row, or a box a pixel high. */
const linesOf = (sheet: Locator) => sheet.evaluate((el, ROWS) => [...el.querySelectorAll<HTMLElement>("*")].flatMap((part) => {
  const row = part.closest(ROWS);
  if (row && row !== part) return [];
  const s = getComputedStyle(part), out: { ink: string; above: number; below: number }[] = [];
  const at = { above: parseFloat(s.marginTop), below: parseFloat(s.marginBottom) };
  if (parseFloat(s.borderTopWidth) > 0) out.push({ ink: s.borderTopColor, ...at });
  if (parseFloat(s.borderBottomWidth) > 0) out.push({ ink: s.borderBottomColor, ...at });
  if (part.getBoundingClientRect().height === 1 && s.backgroundColor !== "rgba(0, 0, 0, 0)") out.push({ ink: s.backgroundColor, ...at });
  return out;
}), ROWS);

const lit = (row: Locator) => row.evaluate((el) => {
  const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)).nextNode()!;
  return { ground: getComputedStyle(el).backgroundColor, ink: getComputedStyle(words.parentElement!).color };
});

/** What the fourteen hold in common: 14 px corners, 5 px inside, a hairline and the lift. */
async function expectSheet(sheet: Locator, name: string): Promise<void> {
  const { shadow, ...is } = await drawn(sheet);
  expect.soft(is, `${name}: its sheet`).toEqual({
    fill: await tone(sheet, "var(--surface-menu-fill)"), blur: "blur(8px)", edge: `1px solid ${await tone(sheet, "var(--border)")}`, corner: "14px", inside: "5px",
  });
  const cast = layers(shadow);
  expect.soft(cast.map(({ x, y, blur, spread, inset }) => ({ x, y, blur, spread, inset })), `${name}: its shadow`).toEqual([{ x: 0, y: 10, blur: 30, spread: 0, inset: false }]);
}

test("the fourteen menus are one sheet, one row and one line", async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(MENUS).toHaveLength(14);
  for (const one of MENUS) {
    await test.step(one.name, async () => {
      await one.visit(page);
      const sheet = await open(page, one);
      await expectSheet(sheet, one.name);

      const [ink, danger, muted, divider, ground, accent] = await Promise.all(
        ["var(--fg)", "var(--danger)", "var(--fg-muted)", "var(--divider)", "var(--accent-dim)", "var(--accent)"].map((value) => tone(sheet, value)),
      );
      const rows = await rowsOf(sheet);
      expect(rows.length, `${one.name}: its rows`).toBeGreaterThan(0);
      for (const row of rows) {
        const what = `${one.name}: ${row.words}`;
        expect.soft({ padding: row.padding, corner: row.corner }, what).toEqual({ padding: "7px 9px", corner: "9px" });
        const own = one.apart?.rows.test(row.words) ? one.apart : undefined;
        expect.soft(row.label, `${what}, its label`).toBe(own?.label ?? "13px 400");
        expect.soft(row.ink, `${what}, its ink`).toBe(own?.ink ? await tone(sheet, own.ink) : row.held ? muted : row.danger ? danger : ink);
        expect.soft(/mono/i.test(row.face), `${what}, in the code face`).toBe(one.code?.test(row.words) ?? false);
      }
      const icons = new Set(rows.map((row) => row.icon));
      if (!["Project filter", "Role in Share", "Assistant's model"].includes(one.name)) expect.soft(icons.size, `${one.name}: icons on every row, or on none`).toBe(1);

      for (const line of await linesOf(sheet)) expect.soft(line.ink, `${one.name}: a line`).toBe(divider);

      if (one.description !== undefined) {
        const words = one.description || new RegExp("near a point");
        const said = sheet.getByText(words).last();
        const read = await said.evaluate((el, ROWS) => {
          const row = el.closest(ROWS)!, s = getComputedStyle(el);
          const label = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, (n) => (n.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)).nextNode()!.parentElement!.getBoundingClientRect();
          const own = el.getBoundingClientRect();
          return { size: s.fontSize, ink: s.color, under: own.top >= label.bottom - 3, along: Math.abs(own.left - label.left) < 1 };
        }, ROWS);
        expect.soft(read, `${one.name}: its description`).toEqual({ size: "11px", ink: muted, under: true, along: true });
      }

      // Under the pointer, then where the keys stand.
      const ready = sheet.locator(`:is(${ROWS}):not([aria-disabled="true"]):not(:disabled):not([data-danger])`);
      await ready.last().hover();
      await expect.soft(async () => expect(await lit(ready.last())).toEqual({ ground, ink: accent }), `${one.name}: the row under the pointer`).toPass({ timeout: 2_000 });
      await page.mouse.move(2, 2);
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await open(page, one, "keys");
      if (one.type) await page.keyboard.press("ArrowDown");
      const on = one.type || one.name === "Workflow input picker" ? sheet.locator('[role="option"][data-active]') : sheet.locator(":focus");
      await expect(on, `${one.name}: one row the keys stand on`).toHaveCount(1);
      await expect.soft(async () => expect((await lit(on)).ground).toBe(ground), `${one.name}: the row the keys stand on`).toPass({ timeout: 2_000 });
      await page.keyboard.press("Escape");
    });
  }
});

test("a tick stands on the chosen row alone, whole and seen", async ({ page }) => {
  for (const [name, chosen] of [["Project filter", ["All projects"]], ["Role in Share", ["Editor"]], ["Assistant's model", ["One model-one", "Model’s own setting"]], ["Workflow input picker", [`${points} 12 rows`]]] as const) {
    await test.step(name, async () => {
      const one = named(name);
      await one.visit(page);
      const sheet = await open(page, one);
      expect.soft(await tickedIn(sheet), name).toEqual(chosen);
      if (name !== "Workflow input picker") return;
      const long = "a_source_whose_name_goes_on_for_longer_than_any_list_is_wide";
      await sheet.getByText(points, { exact: true }).evaluate((el, long) => { el.textContent = long; }, long);
      expect.soft(await tickedIn(sheet), "beside a name cut short").toEqual([`${long} 12 rows`]);
    });
  }
});

test("Delete stands last, red, with the trash, after one line", async ({ page }) => {
  for (const name of ["Project", "Connection", "Layer", "Widget"]) {
    await test.step(name, async () => {
      const one = named(name);
      await one.visit(page);
      const sheet = await open(page, one);
      const rows = await rowsOf(sheet);
      expect.soft(rows.map((row) => row.danger), `${name}: the red row`).toEqual(rows.map((_, i) => i === rows.length - 1));
      expect.soft(rows.at(-1), name).toMatchObject({ words: expect.stringMatching(/^Delete/), icon: true });
      const lines = await linesOf(sheet);
      expect.soft(lines, `${name}: its line`).toEqual([{ ink: await tone(sheet, "var(--divider)"), above: 4, below: 4 }]);
      const remove = sheet.locator(ROWS).last();
      const between = await remove.evaluate((el, ROWS) => {
        const line = el.previousElementSibling, before = line?.previousElementSibling;
        return { line: line?.getAttribute("role"), before: before?.matches(ROWS) || before?.querySelector(ROWS) !== null };
      }, ROWS);
      expect.soft(between, `${name}: what stands above Delete`).toEqual({ line: "separator", before: true });
      await remove.hover();
      expect.soft(await lit(remove), `${name}: Delete lit`).toEqual({ ground: await tone(sheet, "var(--danger-dim)"), ink: await tone(sheet, "var(--danger)") });
      await page.keyboard.press("Escape");
    });
  }
  await test.step("a project one can only leave", async () => {
    await page.goto(`/projects/${world.sharedId}`);
    const sheet = await open(page, named("Project"));
    const rows = await rowsOf(sheet);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ words: "Leave project", danger: true, icon: false });
    expect(await linesOf(sheet)).toEqual([]);
  });
});

test("the SQL page's menus and the assistant's are worked with keys alone", async ({ page }) => {
  test.setTimeout(180_000);
  for (const name of ["SQL snippets", "SQL results, Download", "Assistant's model"]) {
    await test.step(name, async () => {
      const one = named(name);
      await one.visit(page);
      const from = one.from(page);
      const sheet = await open(page, one, "keys");
      const rows = sheet.locator(ROWS);
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(1)).toBeFocused();
      await page.keyboard.press("End");
      await expect(rows.last()).toBeFocused();
      await page.keyboard.press("Home");
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(rows.last()).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(from).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(1)).toBeFocused();
      const file = name.includes("Download") ? page.waitForEvent("download", { timeout: 30_000 }) : null;
      await page.keyboard.press("Enter");
      await expect(sheet).toHaveCount(0);
      // The second row is what was chosen: its query, its file, its model.
      if (name === "SQL snippets") await expect(page.locator(".cm-content")).toContainText("ST_Within(p.");
      if (file) expect((await file).suggestedFilename()).toMatch(/\.parquet$/);
      if (name === "Assistant's model") {
        await expect(from).toContainText("Two");
        await open(page, one, "keys");
        expect(await tickedIn(sheet)).toEqual(["Two model-two", "Model’s own setting"]);
        await page.keyboard.press("Escape");
      }
      await expect(from).toBeFocused();
    });
  }
  await test.step("Download holds the focus from the choice to the file, and opens nothing on the way", async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => { answer = resolve; });
    await page.route("**/api/query/export", async (asked) => { await held; await asked.continue(); });
    await sql(page);
    const sheet = await open(page, named("SQL results, Download"), "keys");
    const file = page.waitForEvent("download", { timeout: 30_000 });
    await page.keyboard.press("Enter");
    await expect(sheet).toHaveCount(0);
    const busy = page.getByRole("button", { name: "Preparing…" });
    await expect(busy).toBeFocused();
    await expect(busy).toHaveAttribute("aria-disabled", "true");
    for (const key of ["Enter", "Space", "ArrowDown"]) await page.keyboard.press(key);
    await busy.click({ force: true });
    await expect(sheet).toHaveCount(0);
    await expect(busy).toBeFocused();
    answer();
    expect((await file).suggestedFilename()).toMatch(/\.csv$/);
    await expect(page.getByRole("button", { name: "Download", exact: true })).toBeFocused();
    await page.unroute("**/api/query/export");
  });
  await test.step("GeoJSON without a geometry is reached and says why it is held", async () => {
    await sql(page);
    const sheet = await open(page, named("SQL results, Download"), "keys");
    await page.keyboard.press("End");
    const held = sheet.getByRole("menuitem", { name: /GeoJSON/ });
    await expect(held).toBeFocused();
    await expect(held).toContainText("Needs a geometry column");
    await page.keyboard.press("Enter");
    await expect(sheet).toBeVisible();
  });
});

test("the focus stays in a menu that asks again or unfolds more rows", async ({ page }) => {
  const at = (words: string | RegExp) => expect(page.getByRole("menuitem", { name: words, exact: typeof words === "string" }), `on ${words}`).toBeFocused();
  for (const [name, asks, again] of [["Connection", "Delete", "Confirm delete"], ["Layer", "Delete layer", "Confirm delete"], ["Layer", "Duplicate", "Create a copy"]] as const) {
    await test.step(`${name}: ${asks}`, async () => {
      const one = named(name);
      await one.visit(page);
      await open(page, one, "keys");
      if (asks === "Duplicate") for (let i = 0; i < 2; i += 1) await page.keyboard.press("ArrowDown");
      else await page.keyboard.press("End");
      await at(asks);
      await page.keyboard.press("Enter");
      await at(again);
      await page.keyboard.press("ArrowDown");
      await at("Cancel");
      await page.keyboard.press("Enter");
      await at(asks);
      await page.keyboard.press("Escape");
      await expect(one.sheet(page)).toHaveCount(0);
      await expect(one.from(page)).toBeFocused();
    });
  }
  await test.step("Layer: Export data unfolds its three files", async () => {
    const one = named("Layer");
    const sheet = await open(page, one, "keys");
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowDown");
    await at("Export data");
    await page.keyboard.press("Enter");
    await expect(sheet.getByRole("menuitem", { name: "Export data" })).toHaveAttribute("aria-expanded", "true");
    await at("Export data");
    for (const words of [/^GeoParquet/, /^GeoJSON/, /^CSV/, "Delete layer"] as const) { await page.keyboard.press("ArrowDown"); await at(words); }
    const files = (await rowsOf(sheet)).filter((row) => /^(GeoParquet|GeoJSON|CSV)/.test(row.words));
    expect(files.map((row) => row.icon), "the files carry no icon").toEqual([false, false, false]);
    expect.soft(files.map((row) => `${row.padding} ${row.corner} ${row.label}`)).toEqual(files.map(() => "7px 9px 9px 13px 400"));
    const left = (words: string) => sheet.getByText(words, { exact: true }).evaluate((el) => el.getBoundingClientRect().left);
    expect.soft(Math.abs((await left("GeoParquet")) - (await left("Export data"))), "the files start where the words above them do").toBeLessThan(1);
  });
});

test("a key held down on Delete asks once, and does not go on to confirm", async ({ page }) => {
  const deleted: string[] = [];
  page.on("request", (asked) => { if (asked.method() === "DELETE") deleted.push(asked.url()); });
  const one = named("Connection");
  await one.visit(page);
  const sheet = await open(page, one, "keys");
  await page.keyboard.press("End");
  // Pressed again without being let go, the browser sends the key as repeated.
  for (let i = 0; i < 5; i += 1) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(sheet.getByRole("menuitem", { name: "Confirm delete" })).toBeFocused();
  expect(deleted).toEqual([]);
});

test("a menu goes with the focus: its button hands on the arrows, and it closes when the focus goes elsewhere", async ({ page }) => {
  const one = named("SQL snippets");
  await one.visit(page);
  const sheet = await open(page, one);
  await expect(one.from(page)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(sheet.locator(ROWS).last()).toBeFocused();
  // The page's own shortcut to the search of the tables.
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("searchbox", { name: "Search tables" }).or(page.getByRole("textbox", { name: "Search tables" }));
  await expect(search).toBeFocused();
  await expect(sheet).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(one.from(page)).not.toBeFocused();
});

test("Enter on a row of a dataset's menu brings the file, and does not open the dataset behind it", async ({ page }) => {
  const opened: string[] = [];
  page.on("request", (asked) => { if (new URL(asked.url()).pathname.startsWith("/tables/")) opened.push(asked.url()); });
  await dataPage(page);
  await page.getByRole("button", { name: "List view", exact: true }).click();
  await expect(page.locator(`[data-table-row="${points}"]`)).toBeVisible();
  const sheet = await open(page, named("Dataset Export"), "keys");
  await page.keyboard.press("End");
  const file = page.waitForEvent("download", { timeout: 30_000 });
  await page.keyboard.press("Enter");
  expect((await file).suggestedFilename()).toMatch(/\.csv$/);
  await expect(sheet).toHaveCount(0);
  await expect(named("Dataset Export").from(page)).toBeFocused();
  expect([new URL(page.url()).pathname, opened]).toEqual(["/data", []]);
});

test("the typing stays in the box while the map search and the input picker are open", async ({ page }) => {
  await test.step("the map search", async () => {
    await builder(page);
    const field = named("Map search").from(page);
    await field.click();
    await page.keyboard.type("tra");
    const sheet = named("Map search").sheet(page);
    await expect(sheet).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(sheet.locator('[role="option"][data-active]')).toHaveCount(1);
    await page.keyboard.type("m");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("tram");
    await expect(sheet).toBeVisible();
  });
  await test.step("the input picker", async () => {
    const one = named("Workflow input picker");
    await one.visit(page);
    const sheet = await open(page, one);
    const field = sheet.getByRole("textbox");
    await expect(field).toBeFocused();
    await page.keyboard.type("menus");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.type("_");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("menus_");
    await expect(sheet.locator(`[data-option="${points}"]`)).toBeVisible();
    await expect(sheet.locator('[role="option"][data-active]')).toHaveCount(1);
    // A source that does not fit, and a heading, are pressed without taking the focus.
    await sheet.locator(`[data-option="${flat}"]`).click({ force: true });
    await page.keyboard.type("f");
    await sheet.getByText("Not accepted here", { exact: true }).click();
    await page.keyboard.type("l");
    await expect(field).toHaveValue("menus_fl");
    await expect(sheet).toBeVisible();
  });
});

/** An account of this test's own, so a look it picks stays with it. */
async function someone(browser: Browser, page: Page, baseURL: string, theme: "light" | "dark"): Promise<{ person: Person; at: Page }> {
  const person = await invitePerson(browser, page.request, baseURL, "Looks", runTag());
  await route(person.context);
  await person.context.addInitScript((t) => { window.localStorage.setItem("dezfil-theme", t); }, theme);
  return { person, at: await person.context.newPage() };
}

for (const theme of ["light", "dark"] as const) {
  test(`the sheet is the menu's own surface under every look (${theme})`, async ({ browser, page, baseURL }) => {
    const { person, at } = await someone(browser, page, baseURL!, theme);
    try {
      await at.goto("/data");
      await seedCsv(at, `looks_${theme}_${tag}`, "name,lon,lat\na,13.4,52.5\n");
      for (const panels of ["glass", "liquid", "paper"]) {
        await setLook(person.api, { panels });
        await at.goto("/data");
        await at.getByRole("button", { name: `Export looks_${theme}_${tag}`, exact: true }).click();
        const sheet = at.getByRole("menu");
        await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
        const is = await drawn(sheet);
        const role = await sheet.evaluate((el) => {
          const probe = document.createElement("i");
          probe.style.cssText = "position:absolute;background:var(--surface-menu-fill);border:var(--surface-menu-edge);box-shadow:var(--surface-menu-shadow)";
          el.append(probe);
          const s = getComputedStyle(probe);
          const out = { fill: s.backgroundColor, edge: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, shadow: s.boxShadow };
          probe.remove();
          return out;
        });
        expect.soft({ fill: is.fill, edge: is.edge, shadow: is.shadow }, `${panels}: the menu's surface`).toEqual(role);
        expect.soft({ corner: is.corner, inside: is.inside }, panels).toEqual({ corner: "14px", inside: "5px" });
        expect.soft(is.shadow, `${panels}: it lifts`).not.toBe("none");
        expect.soft(is.blur === "none", `${panels}: glass blurs, paper is solid`).toBe(panels === "paper");
        await at.keyboard.press("Escape");
      }
    } finally { await closeAll([person]); }
  });
}

test("on a published map the widget's menu is solid, casts its shadow and holds one bare row", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  try {
    await route(context);
    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/v/${world.token}`);
    await page.locator('[data-widget-card="category"] button').first().click();
    const sheet = await open(page, named("Widget"));
    const is = await drawn(sheet);
    expect.soft(colour(is.fill)?.[3], "solid").toBe(1);
    expect.soft(is.blur).toBe("none");
    expect.soft({ corner: is.corner, inside: is.inside }).toEqual({ corner: "14px", inside: "5px" });
    expect.soft(layers(is.shadow).map(({ y, blur }) => ({ y, blur })), "the lift").toEqual([{ y: 10, blur: 30 }]);
    const rows = await rowsOf(sheet);
    expect(rows).toHaveLength(1);
    expect.soft(rows[0]).toMatchObject({ words: "Clear selection", padding: "7px 9px", corner: "9px", label: "13px 400", icon: false });
    expect.soft(await linesOf(sheet)).toEqual([]);
    await sheet.locator(ROWS).hover();
    expect.soft((await lit(sheet.locator(ROWS))).ground).toBe(await tone(sheet, "var(--accent-dim)"));
    // Choosing the one row takes the menu away with its button: the card has the focus then, and Tab goes on into it.
    await page.keyboard.press("Escape");
    await open(page, named("Widget"), "keys");
    await page.keyboard.press("Enter");
    await expect(named("Widget").from(page)).toHaveCount(0);
    const card = page.locator('[data-widget-card="category"]');
    await expect(card).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(card.getByRole("button").first()).toBeFocused();
  } finally { await context.close(); }
});

test("forced colours show the sheet's edge and the lit row, and less transparency makes the sheet solid", async ({ page }) => {
  const one = named("Project");
  await test.step("forced colours", async () => {
    await page.emulateMedia({ forcedColors: "active" });
    await one.visit(page);
    const sheet = await open(page, one, "keys");
    const [sheetGround, highlight, words] = await Promise.all(["Canvas", "Highlight", "HighlightText"].map((value) => tone(sheet, value)));
    const edge = await sheet.evaluate((el) => { const s = getComputedStyle(el); return { width: s.borderTopWidth, style: s.borderTopStyle, ink: s.borderTopColor }; });
    expect.soft({ width: edge.width, style: edge.style }).toEqual({ width: "1px", style: "solid" });
    expect.soft(sameColour(colour(edge.ink), colour(sheetGround)!), "the edge is not the page's ground").toBe(false);
    expect.soft(await lit(sheet.locator(":focus")), "where the keys stand").toEqual({ ground: highlight, ink: words });
    await sheet.locator(ROWS).last().hover();
    expect.soft(await lit(sheet.locator(ROWS).last()), "under the pointer").toEqual({ ground: highlight, ink: words });
  });
  await test.step("forced colours, where the focus stays in the text box: the active row, apart from the chosen one", async () => {
    const list = named("Workflow input picker");
    await list.visit(page);
    const sheet = await open(page, list);
    const chosen = sheet.locator('[role="option"][aria-selected="true"]');
    await expect(chosen).toHaveAttribute("data-option", points);
    await page.keyboard.press("End");
    const active = sheet.locator('[role="option"][data-active]');
    await expect(active).toHaveAttribute("aria-selected", "false");
    const [highlight, words] = await Promise.all(["Highlight", "HighlightText"].map((value) => tone(sheet, value)));
    expect.soft(await lit(active), "the active row").toEqual({ ground: highlight, ink: words });
    expect.soft((await lit(chosen)).ground, "the chosen row, not active").not.toBe(highlight);
    // Nothing in the lit row stands on a ground that hides it.
    const grounds = await active.evaluate((el) => [...el.querySelectorAll("*")].map((part) => getComputedStyle(part).backgroundColor));
    expect.soft(grounds.filter((ground) => colour(ground)?.[3] !== 0)).toEqual([]);

    const search = named("Map search");
    await search.visit(page);
    const found = await open(page, search);
    await page.keyboard.press("ArrowDown");
    await expect(search.from(page)).toBeFocused();
    expect.soft(await lit(found.locator('[role="option"][data-active]')), "the map search's active row").toEqual({ ground: highlight, ink: words });
    await page.emulateMedia({ forcedColors: null });
  });
  await test.step("less transparency", async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
    await one.visit(page);
    const sheet = await open(page, one);
    const is = await drawn(sheet);
    expect.soft(colour(is.fill)?.[3], "solid").toBe(1);
    expect.soft(layers(is.shadow), "and still lifted").toHaveLength(1);
  });
});

test("the menu of a dataset's card in the last row stands whole in the window, clear of the card's edge", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await dataPage(page);
  // The file with a geometry has the longest menu.
  const buttons = page.getByRole("button", { name: /^Export menus_/ });
  await expect(buttons.first()).toBeAttached();
  await page.getByRole("button", { name: "Grid view", exact: true }).click();
  const from = page.getByRole("button", { name: `Export ${points}`, exact: true });
  // The card is brought to the window's very foot.
  await from.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await from.click();
  const sheet = page.getByRole("menu", { name: `Export ${points}` });
  await expect(sheet).toBeInViewport({ ratio: 1 });
  const [box, at] = [(await sheet.boundingBox())!, (await from.boundingBox())!];
  expect(box.y + box.height <= at.y || box.y >= at.y + at.height, "beside its button, not over it").toBe(true);
  const covered = await sheet.locator(ROWS).evaluateAll((rows) => rows.filter((row) => {
    const r = row.getBoundingClientRect();
    return !row.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }).length);
  expect(covered, "rows something else lies over").toBe(0);
});
