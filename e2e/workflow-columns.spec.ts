import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { isAllowedConsoleError } from "./console-allowlist";
import { browserApi, readThenWriteBrowserSetup } from "./edit-basis";
import { FIXTURES_DIR, seedCsv, seedFile, trackConsole } from "./support";

/**
 * Where a new tile lands: in the column after what it reads, in the next
 * free row. A tool added beside a selected tile is saved there and undone
 * in one step; steps another client adds land on an open page as a reload
 * shows them, and are saved with that page's next move, not before.
 */

const runId = Date.now().toString(36);
type Places = Record<string, { x: number; y: number }>;
type Step = { id: string; parameters: Record<string, unknown> };

async function read<T>(page: Page, url: string): Promise<T> {
  const answer = await browserApi(page, "GET", url);
  expect(answer.status, url).toBe(200);
  return answer.json as T;
}
const layoutOf = async (page: Page, id: string) =>
  (await read<{ layout: { steps: Places; sources: Places; updatedAt: string | null } }>(page, `/api/recipes/${id}/layout`)).layout;
const stepsOf = async (page: Page, id: string) => (await read<{ recipe: { steps: Step[] } }>(page, `/api/recipes/${id}`)).recipe.steps;
/** A setup write over the API, with the revision it just read. */
async function write(page: Page, id: string, method: string, url: string, body: unknown): Promise<Record<string, unknown>> {
  const answer = await readThenWriteBrowserSetup(page, `/api/recipes/${id}`, () => ({ method, path: url, body }));
  expect(answer.status, JSON.stringify(answer.json)).toBeLessThan(300);
  return answer.json;
}
const addStep = async (page: Page, id: string, operation: string, parameters: Record<string, unknown>) =>
  ((await write(page, id, "POST", `/api/recipes/${id}/steps`, { operation, parameters })).step as Step).id;

/** Where the canvas has each tile, by its step or table id. */
const placesOf = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>(".react-flow__node")]
        .filter((el) => el.querySelector("[data-node]"))
        .map((el) => {
          const [, x, y] = /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\)/.exec(el.style.transform)!;
          return [el.dataset.id!, { x: Number(x), y: Number(y) }];
        }),
    ),
  );
const tile = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"] [data-v]`);
async function settled(page: Page) {
  await expect(page.locator("[data-workflow-canvas]")).toBeVisible();
  await page.waitForTimeout(400);
}
/** The panel closes and the view fits first: a tile can sit under either. */
async function select(page: Page, id: string) {
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Fit to view" }).click();
  await page.waitForTimeout(350);
  await tile(page, id).click();
}

/** Districts, racks and population as tables, a Spatial join of the first
 * two and a Join by key of that with the third; arranged and saved. */
async function racks(page: Page, tag: string) {
  const districts = `wc_districts_${tag}_${runId}`;
  const bikes = `wc_racks_${tag}_${runId}`;
  const population = `wc_population_${tag}_${runId}`;
  await page.goto("/workflows");
  await seedFile(page, `${districts}.geojson`, fs.readFileSync(path.join(FIXTURES_DIR, "districts.geojson")), "application/geo+json");
  await seedCsv(page, bikes, "name,lon,lat\nalex,13.4133,52.5219\nzoo,13.3327,52.5072\n");
  await seedCsv(page, population, "name,people\nMitte,390000\nPankow,410000\n");
  const id = ((await browserApi(page, "POST", "/api/recipes", { name: `Columns ${tag} ${runId}` })).json.recipe as { id: string }).id;
  const joined = await addStep(page, id, "spatial_join", { left: districts, right: bikes, predicate: "contains", name: `${districts}_joined` });
  const keyed = await addStep(page, id, "join_by_key", { left: `${districts}_joined`, right: population, left_key: "name", right_key: "name", name: `${districts}_keyed` });
  const arranged = {
    steps: { [joined]: { x: 288, y: 184 }, [keyed]: { x: 528, y: 184 } },
    sources: { [districts]: { x: 48, y: 40 }, [bikes]: { x: 48, y: 184 }, [population]: { x: 48, y: 328 } },
    notes: [],
  };
  await write(page, id, "PUT", `/api/recipes/${id}/layout`, arranged);
  return { id, joined, keyed, districts, bikes, population };
}

test("a tool added with a tile selected lands in the next column's free row, and one Undo takes it back", async ({ page }) => {
  const consoleErrors = trackConsole(page);
  const made = await racks(page, "hand");
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  const pane = page.locator("[data-canvas-pane]");
  const addBuffer = async () => {
    const before = new Set((await stepsOf(page, made.id)).map((s) => s.id));
    await pane.getByRole("tab", { name: /^Tools/ }).click();
    await pane.getByRole("button", { name: "Add Buffer" }).click();
    await expect.poll(async () => (await stepsOf(page, made.id)).length).toBe(before.size + 1);
    return (await stepsOf(page, made.id)).find((s) => !before.has(s.id))!;
  };
  const savedPlace = (id: string) => expect.poll(async () => (await layoutOf(page, made.id)).steps[id]);

  await test.step("beside the first table: the free row above the join", async () => {
    await select(page, `src:${made.districts}`);
    const added = await addBuffer();
    expect(added.parameters.input).toBe(made.districts);
    await savedPlace(added.id).toEqual({ x: 288, y: 40 });
    expect((await placesOf(page))[added.id]).toEqual({ x: 288, y: 40 });
    await page.getByRole("button", { name: /^Undo/ }).click();
    await expect.poll(async () => (await stepsOf(page, made.id)).length).toBe(2);
    await savedPlace(added.id).toBeUndefined();
  });

  await test.step("beside the second: under the join", async () => {
    await select(page, `src:${made.bikes}`);
    const added = await addBuffer();
    await savedPlace(added.id).toEqual({ x: 288, y: 328 });
  });

  await test.step("with nothing selected: in view, not in a column", async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Fit to view" }).click();
    await page.waitForTimeout(350);
    const added = await addBuffer();
    expect(added.parameters.input).toBeUndefined();
    // Near the middle of what is in view, or to the right of what stands there.
    await savedPlace(added.id).toBeDefined();
    const box = (await tile(page, added.id).boundingBox())!;
    const stage = (await page.locator("[data-flow-area]").boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - (stage.y + stage.height / 2))).toBeLessThan(stage.height / 4);
  });

  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});

test("steps another client adds land in columns on the open page, as a reload shows them, and are saved with the next move", async ({ page }) => {
  const consoleErrors = trackConsole(page);
  const made = await racks(page, "agent");
  await page.goto(`/workflows/${made.id}`);
  await settled(page);
  const before = await placesOf(page);
  const saved = await layoutOf(page, made.id);
  const layoutWrites: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && /\/layout$/.test(r.url())) layoutWrites.push(r.url());
  });
  const landed: Places = {};

  await test.step("the page reads the workflow again when its run ends, and shows both", async () => {
    // The run's end is held back until the other client has added its steps.
    let release = () => {};
    const added = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/runs\/[^/]+$/, async (route) => {
      await added;
      await route.continue();
    });
    await page.getByRole("button", { name: "Run all" }).click();
    await page.locator("[data-confirm-run]").click();
    await expect
      .poll(async () => (await read<{ runs: { outcome: string | null }[] }>(page, `/api/recipes/${made.id}/runs`)).runs.map((r) => r.outcome !== null))
      .toEqual([true]);
    for (const [name, y] of [["near", 328], ["far", 472]] as const) {
      const id = await addStep(page, made.id, "buffer", { input: `${made.districts}_joined`, distance: 100, name: `${made.districts}_${name}` });
      landed[id] = { x: 528, y };
    }
    release();
    await expect(page.locator("[data-node][data-kind='node']")).toHaveCount(4);
    expect(await placesOf(page)).toEqual({ ...before, ...landed });
  });

  await test.step("a reload shows the same spots, and nothing was written", async () => {
    await page.reload();
    await settled(page);
    expect(await placesOf(page)).toEqual({ ...before, ...landed });
    expect(layoutWrites).toEqual([]);
    expect((await layoutOf(page, made.id)).updatedAt).toBe(saved.updatedAt);
  });

  await test.step("the next move saves them with it", async () => {
    // An arrow key moves the selected tile, and each press is a finished move.
    await select(page, `src:${made.population}`);
    await page.keyboard.press("ArrowDown");
    await expect.poll(async () => (await layoutOf(page, made.id)).steps).toEqual({ ...saved.steps, ...landed });
    expect((await layoutOf(page, made.id)).sources[made.population].y).toBeGreaterThan(328);
  });

  expect(consoleErrors.filter((e) => !isAllowedConsoleError(e.text, e.url))).toEqual([]);
});
