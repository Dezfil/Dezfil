import { afterEach, expect, it, vi } from "vitest";
import type { WorkflowListing } from "../workflow-model";
import { buffer, graphOf, stepOf } from "./canvas-fixtures";
import { wire } from "./fetch-wire";
import { HookHarness } from "./hook-harness";
import type { LayoutRead } from "./placement";
import { reconcileNodes } from "./reconcile-nodes";
import { positionsOf } from "./screen-positions";
import { flowNodes, type FlowNode } from "./to-flow";
import { useRecipeRefresh } from "./use-recipe-refresh";
import { WorkflowDocument } from "./workflow-document";
import type { PageRead } from "./workflow-read";

vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hook-harness")).hookReact }));

/**
 * A read of the workflow on an open page, after a run: what another client
 * added comes with the places it was given, as a fresh page shows it, and
 * nothing else of the arrangement moves.
 */

afterEach(() => vi.unstubAllGlobals());

const layoutWith = (more: Partial<LayoutRead>): LayoutRead => ({ steps: { near: { x: 288, y: 40 } }, sources: { stations: { x: 48, y: 40 } }, notes: [], updatedAt: "2026-01-01T00:00:00.000Z", editRevision: "opened", ...more }) as LayoutRead;
const recipeOf = (revision: string, written: ReturnType<typeof buffer>[]) => ({ id: "w", editRevision: revision, steps: written.map((w, i) => stepOf(w, i)) }) as unknown as WorkflowListing;

/** An open page of one table and one step that reads it. */
function openPage() {
  const w = wire();
  vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w");
  const recipe = recipeOf("opened", [buffer("near", "stations")]);
  const layout = layoutWith({});
  document.install(recipe, layout);
  const page = { live: { recipe, layout, tables: [], operations: [] } as PageRead | null };
  const refresh = new HookHarness(() => useRecipeRefresh("w", document, (value) => { page.live = typeof value === "function" ? value(page.live) : value; }));
  return { w, document, page, refresh: refresh.value, layout };
}
/** Another client has added a step and its table and put both somewhere, and
 * has moved what was there. */
const theirs = [buffer("near", "stations"), buffer("far", "cafes")];
const theirLayout = layoutWith({
  steps: { near: { x: 900, y: 900 }, far: { x: 640, y: 480 } },
  sources: { stations: { x: 800, y: 900 }, cafes: { x: 400, y: 480 }, loose: { x: 0, y: 960 } },
  notes: [{ id: "n", x: 0, y: 0, w: 200, h: 100, color: "yellow", text: "theirs" }],
  editRevision: "theirs",
});

it("brings a step that another client added at the place it was given, with its table", async () => {
  const { w, document, page, refresh, layout } = openPage();
  const done = refresh();
  w.pending("GET", "/api/recipes/w")[0].ok({ recipe: recipeOf("theirs", theirs) });
  await w.settle();
  w.pending("GET", "/api/recipes/w/layout")[0].ok({ layout: theirLayout });
  expect(await done).toBe(true);
  expect(page.live!.recipe.steps.map((s) => s.id)).toEqual(["near", "far"]);
  // Only the new tiles' places: no other tile's, no note and no loose table.
  expect(page.live!.layout).toEqual({ ...layout, steps: { near: { x: 288, y: 40 }, far: { x: 640, y: 480 } }, sources: { stations: { x: 48, y: 40 }, cafes: { x: 400, y: 480 } } });
  // What this page saves next still rests on what it opened with.
  expect([document.revision, document.layout]).toEqual(["opened", layout]);

  const graph = (written: typeof theirs) => graphOf(written);
  const shown = flowNodes(graph(theirs.slice(0, 1)), { "src:stations": { x: 48, y: 40 }, near: { x: 288, y: 40 } }) as FlowNode[];
  expect(positionsOf(reconcileNodes(shown, graph(theirs), page.live!.layout, {})!)).toEqual({
    "src:stations": { x: 48, y: 40 },
    near: { x: 288, y: 40 },
    "src:cafes": { x: 400, y: 480 },
    far: { x: 640, y: 480 },
  });
});

it("asks for the arrangement only when a step is new to the page", async () => {
  const { w, document, page, refresh, layout } = openPage();
  const same = refresh();
  w.pending("GET", "/api/recipes/w")[0].ok({ recipe: recipeOf("opened", theirs.slice(0, 1)) });
  expect(await same).toBe(true);
  // The page's own new step is known before the read brings it.
  document.receive({ editRevision: "mine", step: stepOf(theirs[1], 1) }, "/api/recipes/w/steps", "POST");
  const own = refresh();
  w.pending("GET", "/api/recipes/w")[0].ok({ recipe: recipeOf("mine", theirs) });
  expect(await own).toBe(true);
  expect(w.pending("GET", "/api/recipes/w/layout")).toEqual([]);
  expect(page.live!.layout).toBe(layout);
});

it("lets a new step land by the rule when its arrangement cannot be read", async () => {
  const { w, page, refresh, layout } = openPage();
  const done = refresh();
  w.pending("GET", "/api/recipes/w")[0].ok({ recipe: recipeOf("theirs", theirs) });
  await w.settle();
  w.pending("GET", "/api/recipes/w/layout")[0].refuse(500, "internal", "The server failed.");
  expect(await done).toBe(true);
  expect(page.live!.recipe.steps).toHaveLength(2);
  expect(page.live!.layout).toBe(layout);
});

it("shows a page that was never arranged what the other client saved", async () => {
  const { w, page, refresh } = openPage();
  page.live = { ...page.live!, layout: layoutWith({ steps: {}, sources: {}, updatedAt: null }) };
  const done = refresh();
  w.pending("GET", "/api/recipes/w")[0].ok({ recipe: recipeOf("theirs", theirs) });
  await w.settle();
  w.pending("GET", "/api/recipes/w/layout")[0].ok({ layout: theirLayout });
  await done;
  expect(page.live!.layout).toMatchObject({ steps: { far: { x: 640, y: 480 } }, updatedAt: theirLayout.updatedAt });
});
