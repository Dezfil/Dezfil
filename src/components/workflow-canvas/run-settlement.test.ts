import { afterEach, expect, it, vi } from "vitest";
vi.mock("react", async (original) => ({ ...await original<object>(), ...(await import("./hook-harness")).hookReact }));
import { HookHarness } from "./hook-harness";
import { useRecipeRefresh } from "./use-recipe-refresh";
import { useWorkflowRun } from "./use-workflow-run";
import { WorkflowDocument } from "./workflow-document";
import { RecipeEditor } from "./use-recipe-edits";
import { wire } from "./fetch-wire";
import type { PageRead } from "./workflow-read";
import type { WorkflowListing } from "../workflow-model";
import type { WorkflowRun } from "./run-overlay";

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach((cleanup) => cleanup()); vi.unstubAllGlobals(); });
/** What a run leaves: its changed step counts now, under the version the page
 * has. A change by somebody else beside it comes with a version of its own. */
it.each([
  { pending: false, theirs: false },
  { pending: true, theirs: false },
  { pending: false, theirs: true },
  { pending: true, theirs: true },
])("ends a run of a changed step, and saves the next change unless somebody else changed the workflow ($pending, $theirs)", async ({ pending, theirs }) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w");
  const recipe = { id: "w", editRevision: "planned", steps: [{ id: "a", parameters: { sql: "SELECT 1" }, proposedParameters: { sql: "SELECT 2" } }] } as unknown as WorkflowListing;
  const layout = { steps: {}, sources: {}, notes: [], updatedAt: null, editRevision: "planned" };
  document.install(recipe, layout);
  let live: PageRead | null = { recipe, layout, tables: [], operations: [] };
  const refresh = new HookHarness(() => useRecipeRefresh("w", document, (value) => { live = typeof value === "function" ? value(live) : value; }));
  const editor = new RecipeEditor("w", { onAccepted() {}, onState() {} }, { lockReason: () => null, say() {} }, document);
  const runner = new HookHarness(() => useWorkflowRun("w", { settle: editor.settled, onRecipeChanged: refresh.value, onTablesChanged: async () => true, onRunSeen() {} }, document));
  cleanups.push(() => refresh.unmount(), () => runner.unmount());
  const edit = pending ? editor.edit("a", { sql: "SELECT 3" }) : null;
  const run: WorkflowRun = { id: "r", recipeId: "w", kind: "single", outcome: null, cancelled: false, startedAt: "now", finishedAt: null, members: [] };
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [run] }); await w.settle();
  w.pending("GET", "/api/recipes/w/runs/r")[0].ok({ run: { ...run, outcome: "completed" } }); await w.settle();
  const after = theirs ? "theirs" : "planned";
  const promoted = { ...recipe, editRevision: after, steps: [{ ...recipe.steps[0], parameters: { sql: "SELECT 2" }, proposedParameters: null }] };
  w.pending("GET", "/api/recipes/w")[0].ok({ recipe: promoted }); await w.settle();
  expect(runner.value.state).toMatchObject({ phase: "idle", overlaid: false, readFailure: null, active: null });
  expect(live?.recipe).toEqual(promoted);
  expect(document.revision).toBe("planned");
  const next = edit ?? editor.edit("a", { sql: "SELECT 3" });
  await w.settle();
  expect(editor.drafts.get("a")?.parameters.sql).toBe("SELECT 3");
  const request = w.pending("PATCH", "/api/recipes/w/steps/a")[0];
  expect(request.headers.get("X-Edit-Revision")).toBe("planned");
  if (theirs) {
    request.refuse(409, "stale_revision", "This item has changed. Reload it before trying again."); await w.settle();
    w.pending("GET", "/api/recipes/w")[0].ok({ recipe: { ...promoted, name: "Theirs" } });
    w.pending("GET", "/api/recipes/w/layout")[0].ok({ layout: { ...layout, editRevision: "theirs" } });
    expect(await next).toMatchObject({ kind: "refused", code: "stale_revision" });
    expect(editor.drafts.get("a")?.parameters.sql).toBe("SELECT 3");
    expect(document.stale).toBe(true);
  } else {
    const step = { ...promoted.steps[0], proposedParameters: { sql: "SELECT 3" } };
    request.ok({ step, applied: "proposed", editRevision: "edited" });
    expect(await next).toMatchObject({ kind: "accepted", applied: "proposed" });
    expect(editor.drafts.get("a")).toBeNull();
    expect([document.stale, document.revision]).toEqual([false, "edited"]);
    expect(document.step("a")).toEqual(step);
  }
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [{ ...run, outcome: "completed" }] }); await w.settle();
});
