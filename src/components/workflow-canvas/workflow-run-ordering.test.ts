import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react", async (original) => ({ ...await original<object>(), ...(await import("./hook-harness")).hookReact }));
import { HookHarness } from "./hook-harness";
import { useRunConfirm } from "./use-run-confirm";
import { useWorkflowRun } from "./use-workflow-run";
import { WorkflowDocument } from "./workflow-document";
import { RecipeEditor, savesForRun } from "./use-recipe-edits";
import { LayoutSaveCoordinator } from "./layout-save-coordinator";
import { wire } from "./fetch-wire";

const cleanups: (() => void)[] = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); vi.unstubAllGlobals(); });
it("starts the confirmed middle-node plan from the version it was planned on, without rebasing local edits", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w"); document.accept({ editRevision: "before" });
  const h = new HookHarness(() => useWorkflowRun("w", { settle: async () => null, onRecipeChanged: async () => true, onTablesChanged: async () => true, onRunSeen() {} }, document));
  const flow = new HookHarness(() => useRunConfirm({ runner: h.value }));
  cleanups.push(() => { flow.unmount(); h.unmount(); });
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [] });
  const asking = flow.value.askRun({ id: "b", label: "Middle" }); await w.settle();
  w.pending("POST", "/api/recipes/w/runs")[0].ok({ plan: { kind: "from_step", wide: true, members: ["b", "c"] }, editRevision: "planned-later" });
  await asking; flow.render();
  const confirming = flow.value.confirmRun(); await w.settle();
  const starts = w.pending("POST", "/api/recipes/w/runs");
  expect(starts).toHaveLength(1);
  expect(starts[0].headers.get("X-Edit-Revision")).toBe("planned-later");
  expect(starts[0].body).toEqual({ fromStepId: "b", members: ["b", "c"] });
  starts[0].ok({ run: { id: "r", recipeId: "w", kind: "from_step", outcome: null, members: [] } });
  await confirming; flow.render();
  expect(flow.value.confirm).toBeNull();
  expect(flow.value.refusal).toBeNull();
  expect(document.revision).toBe("before");
});

it("plans after definition and layout settle, and keeps the displayed plan's basis through start", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w"); document.accept({ editRevision: "initial" });
  const editor = new RecipeEditor("w", { onAccepted() {}, onState() {} }, { lockReason: () => null, say() {} }, document);
  const layouts = new LayoutSaveCoordinator("w", { steps: {}, sources: {}, notes: [], updatedAt: null }, { graph: { members: [], edges: [], presentSourceCount: 0 }, onState() {}, lockReason: () => null, say() {} }, document);
  const h = new HookHarness(() => useWorkflowRun("w", { settle: editor.settled, onRecipeChanged: async () => true, onTablesChanged: async () => true, onRunSeen() {} }, document));
  cleanups.push(() => h.unmount());
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [] });
  const edit = editor.edit("a", { name: "new" });
  layouts.save({ positions: { a: { x: 1, y: 2 } }, notes: [] });
  const planning = h.value.plan(); await w.settle();
  expect(w.pending("POST", "/api/recipes/w/runs")).toHaveLength(0);
  w.pending("PATCH", "/api/recipes/w/steps/a")[0].ok({ step: { id: "a", parameters: { name: "new" } }, editRevision: "edited" });
  await edit; await w.settle();
  expect(w.pending("POST", "/api/recipes/w/runs")).toHaveLength(0);
  w.pending("PUT", "/api/recipes/w/layout")[0].ok({ layout: { steps: { a: { x: 1, y: 2 } }, sources: {}, notes: [], updatedAt: "now" }, editRevision: "planned" });
  await w.settle();
  w.pending("POST", "/api/recipes/w/runs")[0].ok({ plan: { kind: "run_all", wide: false, members: ["a"] }, editRevision: "planned" });
  expect(await planning).toMatchObject({ editRevision: "planned" });
  document.accept({ editRevision: "later" });
  const starting = h.value.start({ members: ["a"], editRevision: "planned" }); await w.settle();
  const start = w.pending("POST", "/api/recipes/w/runs")[0];
  expect(start.headers.get("X-Edit-Revision")).toBe("planned");
  expect(start.body).toEqual({ members: ["a"] });
  start.refuse(409, "stale_revision", "This item has changed. Reload it before trying again.");
  expect(await starting).toMatchObject({ kind: "refused", code: "stale_revision", retryable: false });
  expect(w.calls.filter((call) => call.method === "POST")).toHaveLength(2);
});

it.each(["failed", "refused", "pending failure"])("Run all shows confirmation with a %s save, then says there why nothing starts", async (kind) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w"); document.accept({ editRevision: "accepted" });
  const editor = new RecipeEditor("w", { onAccepted() {}, onState() {} }, { lockReason: () => null, say() {} }, document);
  const h = new HookHarness(() => useWorkflowRun("w", { settle: editor.settled, onRecipeChanged: async () => true, onTablesChanged: async () => true, onRunSeen() {} }, document));
  const flow = new HookHarness(() => useRunConfirm({ runner: h.value }));
  cleanups.push(() => { flow.unmount(); h.unmount(); });
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [] });
  const edit = editor.edit("a", { sql: "SELECT 99" });
  const reject = async () => {
    w.pending("PATCH", "/api/recipes/w/steps/a")[0].refuse(kind === "refused" ? 422 : 500, "seeded_failure", "The seeded save failed.");
    // A server that broke over the save may have stored it: it is asked.
    if (kind !== "refused") await w.unchanged("w");
    await edit;
  };
  if (kind !== "pending failure") await reject();
  const asking = flow.value.askRun(null); await w.settle();
  expect(w.pending("POST", "/api/recipes/w/runs"), "the confirmation plan must not wait on a failed save").toHaveLength(1);
  w.pending("POST", "/api/recipes/w/runs")[0].ok({ plan: { kind: "run_all", wide: true, members: ["a", "b"] }, editRevision: "accepted" });
  await asking; flow.render();
  expect(flow.value.confirm?.plan.members).toEqual(["a", "b"]);
  const confirming = flow.value.confirmRun(); await w.settle();
  if (kind === "pending failure") await reject();
  await confirming; flow.render();
  // The question stays, and says why.
  expect(flow.value.confirm).toMatchObject({ plan: { members: ["a", "b"] }, notice: "Couldn't save the change, so nothing started. The seeded save failed." });
  expect([flow.value.confirming, flow.value.refusal]).toEqual([null, null]);
  expect(w.calls.filter(call => call.method === "POST" && !(call.body as { plan?: boolean }).plan)).toHaveLength(0);
});

it("asks again when an accepted pending save changes a confirmation preview", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w"); document.accept({ editRevision: "before" });
  const editor = new RecipeEditor("w", { onAccepted() {}, onState() {} }, { lockReason: () => null, say() {} }, document);
  const h = new HookHarness(() => useWorkflowRun("w", { settle: editor.settled, onRecipeChanged: async () => true, onTablesChanged: async () => true, onRunSeen() {} }, document));
  cleanups.push(() => h.unmount());
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [] });
  const edit = editor.edit("a", { sql: "SELECT 99" });
  const starting = h.value.start({ members: ["a", "b"], editRevision: "before", preview: true }); await w.settle();
  w.pending("PATCH", "/api/recipes/w/steps/a")[0].ok({ step: { id: "a", parameters: { sql: "SELECT 99" } }, editRevision: "after" });
  await edit;
  expect(await starting).toMatchObject({ kind: "refused", code: "plan_changed" });
  expect(document.stale).toBe(false);
  expect(w.pending("POST", "/api/recipes/w/runs")).toHaveLength(0);
});

describe("a confirmed run while the page's last change is on its way", () => {
  const RUNS = "/api/recipes/w/runs", STEP = "/api/recipes/w/steps/a";
  const planned = (editRevision: string, over: object = {}) => ({ plan: { kind: "run_all", wide: true, members: ["a", "b"], ...over }, editRevision });
  const stored = { step: { id: "a", parameters: { sql: "SELECT 99" } }, editRevision: "after" };
  async function asked() {
    const w = wire(); vi.stubGlobal("fetch", w.fetch);
    const document = new WorkflowDocument("w"); document.accept({ editRevision: "before" });
    const editor = new RecipeEditor("w", { onAccepted() {}, onState() {} }, { lockReason: () => null, say() {} }, document);
    const h = new HookHarness(() => useWorkflowRun("w", { ...savesForRun(editor), onRecipeChanged: async () => true, onTablesChanged: async () => true, onRunSeen() {} }, document));
    const flow = new HookHarness(() => useRunConfirm({ runner: h.value }));
    cleanups.push(() => { flow.unmount(); h.unmount(); });
    w.pending("GET", RUNS)[0].ok({ runs: [] });
    const asking = flow.value.askRun(null); await w.settle();
    w.pending("POST", RUNS)[0].ok(planned("before"));
    await asking; flow.render();
    const edit = editor.edit("a", { sql: "SELECT 99" });
    return { w, document, flow, edit, save: () => w.pending("PATCH", STEP)[0], settle: async () => { await w.settle(); flow.render(); } };
  }
  const starts = (w: ReturnType<typeof wire>) => w.calls.filter((call) => call.method === "POST" && !(call.body as { plan?: boolean }).plan);

  it.each(["while it waits", "before it was confirmed"])("goes on by itself once the change is saved %s", async (when) => {
    const c = await asked();
    if (when === "before it was confirmed") { c.save().ok(stored); await c.edit; }
    const confirming = c.flow.value.confirmRun(); await c.settle();
    if (when === "while it waits") {
      expect(c.flow.value.confirming).toBe("saving");
      c.save().ok(stored); await c.edit; await c.settle();
    }
    const again = c.w.pending("POST", RUNS);
    expect(again.map((call) => call.body)).toEqual([{ plan: true }]);
    expect(c.flow.value.confirming, "busy until the plan is there").toBe("saving");
    again[0].ok(planned("after", { steps: [{ stepId: "a", runs: true, changed: true, stoppedBy: null, stoppedReason: null }] })); await c.settle();
    const [start] = starts(c.w);
    expect(start.headers.get("X-Edit-Revision")).toBe("after");
    expect(c.flow.value.confirming).toBe("starting");
    start.ok({ run: { id: "r", recipeId: "w", kind: "run_all", outcome: null, members: [] } });
    await confirming; c.flow.render();
    expect([c.flow.value.confirm, c.flow.value.refusal, c.flow.value.confirming]).toEqual([null, null, null]);
    expect(starts(c.w)).toHaveLength(1);
    expect(c.document.stale).toBe(false);
  });

  it("asks again where other steps would run after it", async () => {
    const c = await asked();
    const confirming = c.flow.value.confirmRun(); await c.settle();
    c.save().ok(stored); await c.edit; await c.settle();
    c.w.pending("POST", RUNS)[0].ok(planned("after", { members: ["a", "b", "c"] }));
    await confirming; c.flow.render();
    expect(c.flow.value.confirm).toMatchObject({ plan: { members: ["a", "b", "c"] }, notice: "The workflow changed while saving. Check the run again." });
    expect([c.flow.value.confirming, starts(c.w)]).toEqual([null, []]);
  });

  it("is let go at once by Cancel, and starts nothing when the change is saved later", async () => {
    const c = await asked();
    const confirming = c.flow.value.confirmRun(); await c.settle();
    c.flow.value.closeConfirm(); c.flow.render();
    expect([c.flow.value.confirm, c.flow.value.confirming]).toEqual([null, null]);
    c.save().ok(stored); await c.edit; await confirming; await c.settle();
    expect(c.w.calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect([c.flow.value.confirm, c.flow.value.refusal]).toEqual([null, null]);
    // Asked anew, it runs.
    const asking = c.flow.value.askRun(null); await c.settle();
    c.w.pending("POST", RUNS)[0].ok(planned("after")); await asking; c.flow.render();
    void c.flow.value.confirmRun(); await c.settle();
    expect(starts(c.w)).toHaveLength(1);
  });

  it("is let go too while the workflow is planned anew after the save", async () => {
    const c = await asked();
    const confirming = c.flow.value.confirmRun(); await c.settle();
    c.save().ok(stored); await c.edit; await c.settle();
    c.flow.value.closeConfirm(); c.flow.render();
    c.w.pending("POST", RUNS)[0].ok(planned("after")); await confirming; await c.settle();
    expect([c.flow.value.confirm, starts(c.w)]).toEqual([null, []]);
  });

  it("cannot be let go once it is on its way to the server", async () => {
    const c = await asked();
    c.save().ok(stored); await c.edit;
    const confirming = c.flow.value.confirmRun(); await c.settle();
    c.w.pending("POST", RUNS)[0].ok(planned("after")); await c.settle();
    c.flow.value.closeConfirm(); c.flow.render();
    expect(c.flow.value.confirm).not.toBeNull();
    starts(c.w)[0].ok({ run: { id: "r", recipeId: "w", kind: "run_all", outcome: null, members: [] } });
    await confirming; c.flow.render();
    expect(c.flow.value.confirm).toBeNull();
  });
});
