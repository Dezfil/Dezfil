import { readThenWriteFilingBrowserSetup } from "./edit-basis";
import type { EditBasis } from "../src/lib/edit-basis";
// The list toolbar's tail: the Sort control and the Grid/List toggle are
// one unit at the toolbar's right end. Across the width band where the
// toolbar wraps, the toggle never sits on a line of its own and never at
// the left: at every width it shares the Sort control's top edge and the
// toolbar's right edge. On the three scoped screens the band runs under
// a project with a deliberately long name, the pressure a real project
// name applies. Red on main in the band where the toggle
// wraps alone (the last flex member drops first, to the left).
// Residue-proof: each screen only needs one item, seeded here and filed
// into the long-named project.
//
// Down to a phone, with the side menu closed and always open, every control
// of the five toolbars stays inside its row and no page scrolls sideways;
// there each list is the test's own.
import { test, expect, type Page } from "@playwright/test";
import { answerLists, inProject, LISTS, sideways } from "./list-answers";
import { routeHouse, seedCsv } from "./support";

const runId = Date.now().toString(36);
const LONG = `A deliberately long project name for the toolbar band ${runId}`;

const api = (page: Page, method: string, pathName: string, body?: unknown, basis?: EditBasis) =>
  page.evaluate(
    async ({ method, pathName, body, basis }) => {
      const r = await fetch(pathName, {
        method,
        headers: { ...(body ? { "content-type": "application/json" } : undefined), ...(basis ? { "X-Edit-Revision": String(basis.editRevision) } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok && r.status !== 204) throw new Error(await r.text());
      const text = r.status === 204 ? "" : await r.text();
      return text ? (JSON.parse(text) as unknown) : null;
    },
    { method, pathName, body, basis },
  );

const lists: { route: string; sort: string; scoped: boolean }[] = [
  { route: "/maps", sort: "Sort maps", scoped: true },
  { route: "/workflows", sort: "Sort workflows", scoped: true },
  { route: "/data", sort: "Sort tables", scoped: true },
  { route: "/projects", sort: "Sort projects", scoped: false },
];

// 1440 down to 640 in 40 px steps: a step narrower than the band where
// a lone toggle (about 86 px with its gap) could hide between two
// steps, and a floor low enough that even the Projects toolbar — search
// and tail only — reaches a wrapped width.
const widths: number[] = [];
for (let w = 1440; w >= 640; w -= 40) widths.push(w);

test("the toolbar's tail wraps as one, to the right", async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");

  await test.step("seed one of each, filed in the long-named project", async () => {
    const pid = (
      (await api(page, "POST", "/api/projects", { name: LONG })) as {
        id: string;
      }
    ).id;
    const mapId = (
      (await api(page, "POST", "/api/maps", { name: `Tail map ${runId}` })) as {
        id: string;
      }
    ).id;
    const recipeId = (
      (await api(page, "POST", "/api/recipes", {
        name: `Tail flow ${runId}`,
      })) as { recipe: { id: string } }
    ).recipe.id;
    const tableName = `tail_${runId}`;
    await seedCsv(page, tableName, "name,lng,lat\nBuoy,7.10,53.52\n");
    const tables = (await api(page, "GET", "/api/tables")) as {
      id: string;
      name: string;
    }[];
    const tableId = tables.find((t) => t.name === tableName)!.id;
    await readThenWriteFilingBrowserSetup(page, {
      addMaps: [mapId],
      addRecipes: [recipeId],
      addTables: [tableId],
    }, expectedRevisions => ({ method: "PATCH", path: `/api/projects/${pid}/members`, body: { ...{
      addMaps: [mapId],
      addRecipes: [recipeId],
      addTables: [tableId],
    }, expectedRevisions } })).then(result => result.json);
  });

  try {
    for (const { route, sort, scoped } of lists) {
      await test.step(`${route} across the band`, async () => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(route);
        if (scoped) {
          // The pressure a real name applies: a long project name on the filter.
          await page.getByRole("button", { name: "Filter by project" }).click();
          await page.getByRole("menuitem", { name: LONG }).click();
          await expect(
            page.getByRole("button", { name: "Filter by project" }),
          ).toContainText(LONG);
        }
        const select = page.getByLabel(sort);
        // The Sort control is the label around the select; the toolbar
        // is the row that holds it.
        const sortBox = select.locator("xpath=ancestor::label[1]");
        const toolbar = select.locator(
          "xpath=ancestor::div[contains(@class,'toolbar')][1]",
        );
        const toggle = page.getByRole("group", { name: "View" });
        await expect(toggle).toBeVisible();
        let oneLine: number | null = null;
        let wrapped: number | null = null;
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => r(null))),
          );
          const s = (await sortBox.boundingBox())!;
          const v = (await toggle.boundingBox())!;
          const t = (await toolbar.boundingBox())!;
          expect(
            Math.abs(v.y - s.y),
            `${route} at ${width}: the toggle shares the Sort control's top edge`,
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(v.x + v.width - (t.x + t.width)),
            `${route} at ${width}: the toggle sits at the toolbar's right edge`,
          ).toBeLessThanOrEqual(1);
          if (s.y > t.y + 1) wrapped = wrapped ?? width;
          else oneLine = oneLine ?? width;
        }
        // Both states must be observed, or the loop above proves
        // nothing about wrapping (raised at review).
        expect(oneLine, `${route}: a one-line width was observed`).not.toBeNull();
        expect(wrapped, `${route}: a wrapped width was observed`).not.toBeNull();
        console.log(
          `${route}: one line at ${oneLine} px, wrapped from ${wrapped} px`,
        );
      });
    }
  } finally {
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});

test("no control leaves its row and no list page scrolls sideways, from a desk down to a phone", async ({ page, context }) => {
  test.setTimeout(240_000);
  const answers = await answerLists(context);
  const wrong: string[] = [];
  for (const rail of ["closed", "open"] as const) {
    for (const p of Object.values(LISTS).filter((list) => list.sort)) {
      answers.reset();
      const names = ["Quays", "Roads", "Trees", "Wells"].map(p.item);
      answers.say(p.list, { items: names });
      await page.setViewportSize({ width: 1440, height: 844 });
      let address = p.path;
      if (p.scoped) {
        // The pressure a real name applies: a long project name on the filter.
        answers.say("/api/projects", { items: [LISTS.projects.item(LONG)] });
        answers.say(inProject(p, LONG), { items: names });
        address += `?project=${encodeURIComponent(LONG)}`;
      }
      await page.goto(address);
      await expect(page.locator("main").getByText("Quays").first()).toBeVisible();
      // The side menu as the account's Always open draws it.
      if (rail === "open") await page.evaluate(() => document.documentElement.setAttribute("data-look-rail", "open"));
      for (const typed of ["", "hexbin"]) {
        await page.getByRole("textbox", { name: p.search }).fill(typed);
        // The longest button of the block clears a filter too.
        const chips = page.getByRole("group", { name: /^Filter / }).getByRole("button");
        if (typed && (await chips.count())) await chips.last().click();
        for (const width of [1440, 1100, 900, 701, 700, 560, 390]) {
          await page.setViewportSize({ width, height: 844 });
          const found = await page.evaluate(() => {
            const main = document.querySelector("main")!;
            const out: string[] = [];
            for (const row of main.querySelectorAll<HTMLElement>("[data-list-heading], [class*=toolbar], [data-list-shows] > [data-on]")) {
              const edge = row.getBoundingClientRect();
              for (const el of row.querySelectorAll<HTMLElement>("button, a, input, select, [data-list-count]")) {
                const box = el.getBoundingClientRect();
                if (box.width > 0 && (box.left < edge.left - 1 || box.right > edge.right + 1)) {
                  out.push(`${el.getAttribute("aria-label") ?? el.textContent?.trim()} by ${Math.round(Math.max(edge.left - box.left, box.right - edge.right))}px`);
                }
              }
            }
            return out;
          });
          const over = await sideways(page);
          if (over > 0) found.push(`the page scrolls sideways by ${over}px`);
          if (found.length) wrong.push(`${p.title} at ${width}, side menu ${rail}${typed ? ", no match" : ""}: ${found.join("; ")}`);
        }
      }
    }
  }
  expect(wrong).toEqual([]);
});
