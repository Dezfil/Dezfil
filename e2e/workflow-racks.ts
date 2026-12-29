import fs from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { browserApi, readThenWriteBrowserSetup } from "./edit-basis";
import { FIXTURES_DIR, canvasAtRest, seedCsv, seedFile } from "./support";

/**
 * One workflow for the canvas's landing and line cases, authored over the
 * API, and how a case reads the tiles and lines it draws.
 */

const runId = Date.now().toString(36);
export type Places = Record<string, { x: number; y: number }>;
type Step = { id: string; parameters: Record<string, unknown> };

export async function read<T>(page: Page, url: string): Promise<T> {
  const answer = await browserApi(page, "GET", url);
  expect(answer.status, url).toBe(200);
  return answer.json as T;
}
export const layoutOf = async (page: Page, id: string) =>
  (await read<{ layout: { steps: Places; sources: Places; updatedAt: string | null } }>(page, `/api/recipes/${id}/layout`)).layout;
export const stepsOf = async (page: Page, id: string) => (await read<{ recipe: { steps: Step[] } }>(page, `/api/recipes/${id}`)).recipe.steps;
/** A setup write over the API, with the revision it just read. */
export async function write(page: Page, id: string, method: string, url: string, body: unknown): Promise<Record<string, unknown>> {
  const answer = await readThenWriteBrowserSetup(page, `/api/recipes/${id}`, () => ({ method, path: url, body }));
  expect(answer.status, JSON.stringify(answer.json)).toBeLessThan(300);
  return answer.json;
}
export const addStep = async (page: Page, id: string, operation: string, parameters: Record<string, unknown>) =>
  ((await write(page, id, "POST", `/api/recipes/${id}/steps`, { operation, parameters })).step as Step).id;

/** Where the canvas has each tile, by its step or table id. */
export const placesOf = (page: Page) =>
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
export const tile = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"] [data-v]`);
export async function settled(page: Page) {
  await expect(page.locator("[data-workflow-canvas]")).toBeVisible();
  await page.waitForTimeout(400);
}
/** Opening a step's panel moves the canvas sideways until the step stands
 * beside it. A press at a place read before that would miss. */
export async function atRest(page: Page) {
  const view = page.locator(".react-flow__viewport");
  let last = "";
  await expect.poll(async () => {
    const before = last;
    last = (await view.getAttribute("style")) ?? "";
    return last === before;
  }, { intervals: [120] }).toBe(true);
}
/** The panel closes and the view fits first: a tile can sit under either. */
export async function select(page: Page, id: string) {
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Fit to view" }).click();
  await page.waitForTimeout(350);
  await tile(page, id).click();
}

/** Districts, racks and population as tables, a Spatial join of the first
 * two and a Join by key of that with the third; arranged and saved. */
export async function racks(page: Page, tag: string) {
  const districts = `rk_districts_${tag}_${runId}`;
  const bikes = `rk_racks_${tag}_${runId}`;
  const population = `rk_population_${tag}_${runId}`;
  await page.goto("/workflows");
  await seedFile(page, `${districts}.geojson`, fs.readFileSync(path.join(FIXTURES_DIR, "districts.geojson")), "application/geo+json");
  await seedCsv(page, bikes, "name,lon,lat\nalex,13.4133,52.5219\nzoo,13.3327,52.5072\n");
  await seedCsv(page, population, "name,people\nMitte,390000\nPankow,410000\n");
  const id = ((await browserApi(page, "POST", "/api/recipes", { name: `Racks ${tag} ${runId}` })).json.recipe as { id: string }).id;
  const joined = await addStep(page, id, "spatial_join", { left: districts, right: bikes, predicate: "contains", carry: [{ aggregate: "count" }], name: `${districts}_joined` });
  const keyed = await addStep(page, id, "join_by_key", { left: `${districts}_joined`, right: population, left_key: "name", right_key: "name", name: `${districts}_keyed` });
  const arranged = {
    steps: { [joined]: { x: 288, y: 184 }, [keyed]: { x: 528, y: 184 } },
    sources: { [districts]: { x: 48, y: 40 }, [bikes]: { x: 48, y: 184 }, [population]: { x: 48, y: 328 } },
    notes: [],
  };
  await write(page, id, "PUT", `/api/recipes/${id}/layout`, arranged);
  return { id, joined, keyed, districts, bikes, population };
}

/** The path every line draws, by its two tiles and its port. The library
 * measures the ports on the screen, so a curve's numbers carry its zoom's
 * rounding far behind the point. */
export const linesOf = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<SVGGElement>(".react-flow__edge")].map((el) => {
        const path = el.querySelector(".react-flow__edge-path")!.getAttribute("d")!;
        return [el.dataset.id!, path.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10))];
      }),
    ),
  );
/** A path that is one curve, not a way around tiles. */
export const isCurve = (d: string) => /^M[-\d. ]+C[-\d. ,]+$/.test(d);

/** Takes a tile in hand and moves it by so much of the canvas, at its zoom.
 * The library counts from the first movement it sees, so a small one comes
 * first. The caller lets go. */
export async function pickUp(page: Page, id: string, dx: number, dy: number) {
  await canvasAtRest(page);
  const box = (await tile(page, id).boundingBox())!;
  const zoom = await page.locator(".react-flow__viewport").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  const [x, y] = [box.x + box.width / 2 + 2, box.y + box.height / 2 + 2];
  await page.mouse.move(x - 2, y - 2);
  await page.mouse.down();
  await page.mouse.move(x, y);
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (dx * zoom * i) / 8, y + (dy * zoom * i) / 8);
}
