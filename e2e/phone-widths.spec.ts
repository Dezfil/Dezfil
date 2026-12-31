// The pages that stood out of a phone's window to the right: a project, a
// dataset, every tab of Settings and the API reference. Each is measured at 390 and
// at 360 px, light and dark, for everybody who sees another set of buttons,
// with a long name that has places to break and with one that has none. The
// menu of a project is walked by keyboard on a phone and on a computer.
import { expect, test, type Page } from "@playwright/test";
import { SETTINGS_TABS } from "../src/components/settings/settings-tabs";
import { closeAll, createProject, invitePerson, runTag, share, uploadSentinel, type Person } from "./sharing-support";
import { routeHouse } from "./support";

const PHONES = [390, 360] as const;
const THEMES = ["light", "dark"] as const;
const PROJECT_NAMES = {
  "with spaces": "Berlin cycling safety and every bicycle accident of the year",
  "with _": "berlin_cycling_safety_and_every_bicycle_accident_of_the_year",
  "with nothing to break after": "Fahrradverkehrssicherheitsuntersuchungsergebnisse",
} as const;

/** What stands past the window's right edge: nothing, or how far the page
 * scrolls and the outermost parts there, each by its tag, id and class. */
const past = (page: Page) => page.evaluate(() => {
  const width = document.documentElement.clientWidth;
  const over = document.documentElement.scrollWidth - width;
  if (over <= 0) return [];
  const beyond = (el: Element) => el.getBoundingClientRect().right > width + 0.5;
  return [`${over}px wider`, ...[...document.querySelectorAll("body *")]
    .filter(el => beyond(el) && el.parentElement !== null && !beyond(el.parentElement))
    .map(el => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${el.getAttribute("class") ?? ""} to ${Math.round(el.getBoundingClientRect().right)}px`)];
});

/** Whether every button around the given one stands in one row, and in the window. */
const oneRow = (page: Page, row: string) => page.evaluate((selector) => {
  const buttons = [...document.querySelector(selector)!.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
  const middles = buttons.map((box) => box.top + box.height / 2);
  return {
    buttons: buttons.length,
    apart: Math.round(Math.max(...middles) - Math.min(...middles)),
    inside: buttons.every((box) => box.right <= document.documentElement.clientWidth),
  };
}, row);

/** The name in the page's head is drawn whole: nothing of it is cut off. */
const nameWhole = async (page: Page, name: string) => {
  const head = page.getByRole("heading", { level: 1 });
  await expect(head).toHaveText(name);
  expect(await head.evaluate((h1) => h1.scrollWidth - h1.clientWidth), "the name is cut").toBeLessThanOrEqual(0);
};

async function inTheme(page: Page, theme: (typeof THEMES)[number]): Promise<void> {
  await page.evaluate((value) => localStorage.setItem("dezfil-theme", value), theme);
  await page.reload();
  // Dark is marked on the document; light is what is there without a mark.
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme === "dark")).toBe(theme === "dark");
}

test("a project fits on a phone for its owner, an Editor and a Viewer, and an empty one too", async ({ browser, request, baseURL }) => {
  test.setTimeout(600_000);
  const tag = runTag();
  const people: Person[] = [];
  try {
    for (const first of ["Ada", "Eli", "Vic"]) people.push(await invitePerson(browser, request, baseURL!, first, tag));
    const [ada, eli, vic] = people;
    const dataset = await uploadSentinel(ada, `roads_${tag}`, "ada_roads");
    const projects: { name: string; id: string; empty: boolean }[] = [];
    for (const name of Object.values(PROJECT_NAMES)) {
      projects.push({ name: `${name}${name.includes(" ") ? " " : name.includes("_") ? "_" : ""}${tag}`, id: "", empty: false });
    }
    projects.push({ name: `Empty ${tag}`, id: "", empty: true });
    for (const project of projects) {
      project.id = await createProject(ada, project.name, project.empty ? {} : { addTables: [dataset.id] });
      const note = await ada.api.patch(`/api/projects/${project.id}`, { data: { note: `Where cyclists get hurt, and how that changes. See ${"a".repeat(60)}.` } });
      expect(note.status(), await note.text()).toBe(200);
      await share(ada, project.id, eli, "editor");
      await share(ada, project.id, vic, "viewer");
    }

    for (const [person, role] of [[ada, "owner"], [eli, "Editor"], [vic, "Viewer"]] as const) {
      const page = await person.context.newPage();
      await routeHouse(person.context, { basemapStyleStub: true });
      for (const project of projects) {
        for (const theme of THEMES) {
          await test.step(`${role}: ${project.name}, ${theme}`, async () => {
            await page.setViewportSize({ width: PHONES[0], height: 844 });
            await page.goto(`/projects/${project.id}`);
            await inTheme(page, theme);
            for (const width of PHONES) {
              await page.setViewportSize({ width, height: 844 });
              await nameWhole(page, project.name);
              expect(await past(page), `at ${width}`).toEqual([]);
              expect(await oneRow(page, "[data-head-acts]"), `at ${width}`).toEqual({ buttons: role === "owner" ? 3 : role === "Editor" ? 2 : 1, apart: 0, inside: true });
              await expect(page.getByRole("button", { name: "Export project" })).toHaveCount(0);
            }
          });
        }
      }
      const rows = async (width: number, id: string) => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`/projects/${id}`);
        await page.getByRole("button", { name: "More", exact: true }).click();
        const menu = page.getByRole("menu", { name: "Project actions" });
        await expect(menu).toBeVisible();
        const said = await menu.locator('[role="menuitem"], [role="separator"]').evaluateAll((all) =>
          all.map((one) => (one.getAttribute("role") === "separator" ? "---" : one.textContent!.trim())));
        await page.keyboard.press("Escape");
        return said;
      };
      await test.step(`${role}: Export project is in the menu on a phone and beside it on a computer`, async () => {
        const full = projects[0].id, empty = projects.at(-1)!.id;
        const own = role === "owner";
        expect(await rows(390, full)).toEqual([
          ...(role === "Viewer" ? [] : ["New map", "New workflow", "Add data", "---"]),
          ...(own ? ["Rename", "Export project", "---", "Delete project"] : ["Export project", "---", "Leave project"]),
        ]);
        expect(await rows(390, empty)).toEqual(own ? ["Rename", "---", "Delete project"] : ["Leave project"]);
        expect(await rows(1440, full)).toEqual(own ? ["Rename", "---", "Delete project"] : ["Leave project"]);
        await expect(page.getByRole("button", { name: "Export project" })).toBeVisible();
      });
      await page.close();
    }

    await test.step("by keyboard: the arrows meet Export project on a phone, and only what is seen on a computer", async () => {
      const page = await ada.context.newPage();
      const more = page.getByRole("button", { name: "More", exact: true });
      const row = (name: string) => page.getByRole("menuitem", { name, exact: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/projects/${projects[0].id}`);
      await more.focus();
      await page.keyboard.press("Enter");
      for (const name of ["New map", "New workflow", "Add data", "Rename", "Export project"]) {
        await expect(row(name)).toBeFocused();
        if (name !== "Export project") await page.keyboard.press("ArrowDown");
      }
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog", { name: `Export ${projects[0].name}` })).toBeVisible();
      await page.keyboard.press("Escape");
      // An open menu closes when its window is resized, so the next one is
      // opened only once the page has heard of its new size.
      const heard = await page.evaluateHandle(() => {
        const size = { changed: false };
        addEventListener("resize", () => { size.changed = true; }, { once: true });
        return size;
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForFunction((size) => size.changed, heard);
      await more.focus();
      await page.keyboard.press("Enter");
      await expect(row("Rename")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(row("Delete project")).toBeFocused();
      await page.close();
    });
  } finally { await closeAll(people); }
});

test("a dataset fits on a phone, one's own and somebody else's, with its five buttons in one row", async ({ browser, request, baseURL }) => {
  test.setTimeout(600_000);
  const tag = runTag();
  const people: Person[] = [];
  try {
    for (const first of ["Ada", "Vic"]) people.push(await invitePerson(browser, request, baseURL!, first, tag));
    const [ada, vic] = people;
    const upload = async (name: string, csv: string): Promise<{ id: string; name: string }> => {
      const answer = await ada.api.post("/api/tables", { multipart: { file: { name: `${name}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv) } } });
      expect(answer.status(), await answer.text()).toBe(201);
      return answer.json();
    };
    const points = "place,lon,lat\nAlex,13.4132,52.5219\nZoo,13.3326,52.5073\n", words = "place,visitors\nAlex,120\nZoo,80\n";
    const datasets = {
      "with _": await upload(`cyclist_collisions_of_every_district_in_the_year_2025_${tag}`, points),
      "with nothing to break after": await upload(`fahrradverkehrssicherheitsuntersuchungsergebnisse${tag}`, points),
      "without geometry": await upload(`visitors_of_every_district_in_the_year_2025_${tag}`, words),
    };
    const project = await createProject(ada, `Survey ${tag}`, { addTables: Object.values(datasets).map(({ id }) => id) });
    await share(ada, project, vic, "viewer");

    /** A dataset that was imported from an address, which is the one kind with
     * Refresh; its refresh never ends. */
    let imported = false;
    const handler: NonNullable<Parameters<typeof routeHouse>[1]>["handler"] = async (route) => {
      const { pathname } = new URL(route.request().url());
      if (!imported || !pathname.startsWith("/api/tables/")) return false;
      if (pathname.endsWith("/refresh")) return true;
      if (route.request().method() !== "GET" || pathname.split("/").length !== 4) return false;
      const answer = await route.fetch();
      const table = await answer.json();
      await route.fulfill({ response: answer, json: { ...table, source: "url", sourceParams: { url: `https://data.example.org/${"open-data-".repeat(12)}.csv` } } });
      return true;
    };

    const measure = async (page: Page, name: string, row: string, buttons: number) => {
      for (const width of PHONES) {
        await page.setViewportSize({ width, height: 844 });
        await nameWhole(page, name);
        expect(await past(page), `at ${width}`).toEqual([]);
        expect(await oneRow(page, row), `at ${width}`).toEqual({ buttons, apart: 0, inside: true });
      }
    };
    /** The row the button for SQL stands in: every dataset has that one. */
    const ROW = 'div:has(> button[aria-label^="Query "])';

    for (const [person, whose] of [[ada, "one's own"], [vic, "somebody else's"]] as const) {
      const own = person === ada;
      const page = await person.context.newPage();
      await routeHouse(person.context, { basemapStyleStub: true, handler });
      for (const [kind, { name }] of Object.entries(datasets)) {
        for (const theme of THEMES) {
          await test.step(`${whose}, ${kind}, ${theme}`, async () => {
            await page.setViewportSize({ width: PHONES[0], height: 844 });
            await page.goto(`/tables/${own ? name : `${ada.sqlName}.${name}`}`);
            await inTheme(page, theme);
            await expect(page.getByRole("tab", { name: "Map preview" })).toBeVisible();
            // The green one, SQL and Export; the owner deletes it too. A
            // dataset that is not one's own has no Set geometry.
            const green = kind === "without geometry" ? (own ? "Set geometry" : null) : "Add to a map";
            if (green) await expect(page.getByRole("button", { name: green, exact: true })).toBeVisible();
            await measure(page, name, ROW, (green ? 1 : 0) + 2 + (own ? 1 : 0));
            if (!own) await expect(page.locator("[data-owner-only]")).toHaveText("Only Ada can change or delete it.");
            await page.getByRole("tab", { name: "Data preview" }).click();
            await expect(page.getByRole("tab", { name: "Data preview" })).toHaveAttribute("aria-selected", "true");
            await measure(page, name, ROW, (green ? 1 : 0) + 2 + (own ? 1 : 0));
          });
        }
      }
      if (own) {
        for (const [kind, { name }] of Object.entries(datasets)) {
          await test.step(`${whose}, ${kind}, with Refresh, at rest and while it runs`, async () => {
            imported = true;
            await page.setViewportSize({ width: PHONES[0], height: 844 });
            await page.goto(`/tables/${name}`);
            const refresh = page.locator("[data-refresh-table]");
            await expect(refresh).toBeVisible();
            const buttons = await page.locator('[data-add-to-map="primary"], [data-set-geometry-door="primary"]').count() + 4;
            await measure(page, name, ROW, buttons);
            await refresh.click();
            await expect(refresh).toHaveAttribute("aria-disabled", "true");
            await measure(page, name, ROW, buttons);
            imported = false;
          });
        }
        await test.step("with the panel to set a geometry open", async () => {
          await page.setViewportSize({ width: PHONES[0], height: 844 });
          await page.goto(`/tables/${datasets["without geometry"].name}?geometry=set`);
          await expect(page.locator("[data-set-geometry-panel]")).toBeVisible();
          for (const width of PHONES) {
            await page.setViewportSize({ width, height: 844 });
            expect(await past(page), `at ${width}`).toEqual([]);
          }
        });
      }
      await page.close();
    }
  } finally { await closeAll(people); }
});

/** How the rows of the tab on screen are laid out: the room between a label
 * and the control under it, or "beside" where it stands at its right. */
const rowsOf = (page: Page, tab: string) => page.locator(`[data-tab="${tab}"] [role="group"][aria-labelledby$="-label"]`).evaluateAll((controls) =>
  [...new Set(controls.filter((control) => (control as HTMLElement).checkVisibility()).map((control) => {
    const label = control.previousElementSibling!.getBoundingClientRect(), box = control.getBoundingClientRect();
    return box.left >= label.right ? "beside" : Math.round(box.top - label.bottom);
  }))]);

test("every tab of Settings fits on a phone, for an admin and for somebody who is none", async ({ browser, page: admin, request, baseURL }) => {
  test.setTimeout(600_000);
  const tag = runTag();
  let member: Person | undefined;
  try {
    member = await invitePerson(browser, request, baseURL!, "Mia", tag);
    /** Every setting that a variable of the server can decide, decided by it:
     * the longest names stand in the page then. */
    let decided = false;
    await routeHouse(admin.context(), { handler: async (route) => {
      if (!decided || route.request().method() !== "GET" || new URL(route.request().url()).pathname !== "/api/instance/settings") return false;
      const answer = await route.fetch();
      const read = await answer.json() as { settings: Record<string, { environment?: string | null }> };
      const settings = Object.fromEntries(Object.entries(read.settings).map(([key, setting]) =>
        [key, setting.environment ? { ...setting, locked: true, source: "environment" } : setting]));
      await route.fulfill({ response: answer, json: { ...read, settings } });
      return true;
    } });
    await routeHouse(member.context);
    const theirs = await member.context.newPage();

    const walk = async (page: Page, tabs: readonly string[]) => {
      const wide: Record<string, string[]> = {};
      await page.goto("/settings/account");
      for (const theme of THEMES) {
        await inTheme(page, theme);
        for (const tab of tabs) {
          await page.setViewportSize({ width: PHONES[0], height: 844 });
          await page.goto(`/settings/${tab}`);
          const pane = page.locator(`[data-tab="${tab}"]`);
          await expect(pane.getByRole("region").first()).toBeVisible();
          await expect(pane.getByText(/^Loading/)).toHaveCount(0);
          for (const width of PHONES) {
            await page.setViewportSize({ width, height: 844 });
            const found = await past(page);
            if (found.length) wide[`${tab}, ${theme}, ${width}`] = found;
            // The same distance in every tab.
            const rows = await rowsOf(page, tab);
            if (rows.length) expect(rows, `${tab} at ${width}`).toEqual([8]);
          }
        }
      }
      expect(wide).toEqual({});
    };
    const all = SETTINGS_TABS.map(({ id }) => id);
    await test.step("an admin", () => walk(admin, all));
    await test.step("an admin, the server's environment deciding what it can", async () => {
      decided = true;
      await walk(admin, all);
      decided = false;
    });
    await test.step("somebody who is no admin", () => walk(theirs, SETTINGS_TABS.filter(({ adminOnly }) => !adminOnly).map(({ id }) => id)));

    await test.step("on a computer a field stays beside its label", async () => {
      await admin.setViewportSize({ width: 1280, height: 900 });
      await admin.goto("/settings/limits");
      await expect(admin.locator("#limits-public")).toBeVisible();
      expect(await rowsOf(admin, "limits")).toEqual(["beside"]);
    });
  } finally { await closeAll([member]); }
});

test("the API reference fits on a phone, with its longest addresses", async ({ page }) => {
  await routeHouse(page.context());
  await page.setViewportSize({ width: PHONES[0], height: 844 });
  await page.goto("/developer");
  await expect(page.getByText("/api/imports/overture/divisions/countries", { exact: true })).toBeVisible();
  for (const width of PHONES) {
    await page.setViewportSize({ width, height: 844 });
    expect(await past(page), `at ${width}`).toEqual([]);
  }
});
