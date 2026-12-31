import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("react", async (original) => ({ ...await original<object>(), ...(await import("./hook-harness")).hookReact }));
vi.mock("../server-wait", async (original) => ({ ...await original<typeof import("../server-wait")>(), pause: async () => {} }));
vi.mock("./edits-context", () => ({ useEdits: () => context.edits }));
vi.mock("./workflow-facts", () => ({ useWorkflowFacts: () => ({ drafts: (context.edits as RecipeEditor).drafts }) }));
vi.mock("./run-context", () => ({ useRunner: () => context.runner }));
const context = vi.hoisted(() => ({ edits: null as unknown, runner: null as unknown }));
import { HookHarness } from "./hook-harness";
import { RecipeEditor, savesForRun } from "./use-recipe-edits";
import { useWorkflowRun } from "./use-workflow-run";
import { usePanelDraft } from "./use-panel-draft";
import { useRunConfirm } from "./use-run-confirm";
import { useHeldBackSteps } from "./use-unsaved-changes";
import { wire } from "./fetch-wire";
import type { WorkflowStep } from "../workflow-model";
import { HELD_REASON } from "@/lib/operations/held-back";

/**
 * A wrong value that is typed and not saved is its own step's. The other steps
 * run; its step is held back rather than run with its older settings; and what
 * was typed stays in its field.
 */

const RUNS = "/api/recipes/w/runs", WRONG = "Fix the distance first: A distance is more than 0 metres.";
const stepOf = (id: string, parameters: Record<string, unknown>): WorkflowStep => ({ id, parameters, proposedParameters: null, ordinal: 0, operation: "buffer", output: null, condition: "ready", conditions: ["ready"], causes: [], missingInputs: [], inputs: [], reads: [], latestAttempt: null, lastSuccessAt: null });
const props = { step: stepOf("a", { distance: 10 }), operation: null, effective: { distance: 10 } };
const started = (kind: string) => ({ run: { id: "r", recipeId: "w", kind, outcome: null, cancelled: false, startedAt: "2026-12-30", finishedAt: null, members: [] } });
const cleanups: (() => void)[] = [];
let w: ReturnType<typeof wire>, editor: RecipeEditor, runner: HookHarness<ReturnType<typeof useWorkflowRun>>, flow: HookHarness<ReturnType<typeof useRunConfirm>>;
beforeEach(async () => {
  w = wire(); vi.stubGlobal("fetch", w.fetch);
  vi.stubGlobal("document", { addEventListener() {}, removeEventListener() {}, activeElement: null });
  editor = new RecipeEditor("w", { onState() {}, onAccepted() {} }, { lockReason: () => null, say() {} });
  runner = new HookHarness(() => useWorkflowRun("w", { ...savesForRun(editor), onRecipeChanged: async () => true, onTablesChanged: async () => true, onRunSeen() {} }));
  flow = new HookHarness(() => useRunConfirm({ runner: runner.value }));
  cleanups.push(() => flow.unmount(), () => runner.unmount());
  w.pending("GET", RUNS)[0].ok({ runs: [] });
  context.edits = editor; context.runner = runner.value;
  await w.settle();
});
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); vi.unstubAllGlobals(); });

const panelOf = (p = props) => { const panel = new HookHarness(() => usePanelDraft(p)); cleanups.push(() => panel.unmount()); return panel; };
/** The panel of step a with a distance nobody can save, as its form marks it. */
const typedWrong = () => {
  const panel = panelOf();
  panel.value.set("distance", -5, false); panel.render(); panel.value.setInvalid(WRONG); panel.render();
  return panel;
};
/** A distance the server refuses, for a reason the form does not know. */
const refusedByServer = async () => {
  const panel = panelOf();
  panel.value.set("distance", 7, true); panel.render();
  const flushed = runner.value.flushPanel();
  w.pending("PATCH", "/api/recipes/w/steps/a")[0].refuse(400, "invalid_request", WRONG);
  await flushed; panel.render();
  return panel;
};

describe.each([["the form refuses", async () => typedWrong(), -5], ["the server refuses", refusedByServer, 7]] as const)("a typed value %s", (_, type, typed) => {
  it("does not stop the run of another step, and stays in its field", async () => {
    const panel = await type();
    const running = runner.value.runNode("b"); await w.settle();
    const starts = w.pending("POST", "/api/recipes/w/steps/b/run");
    expect(starts).toHaveLength(1);
    starts[0].ok(started("single"));
    expect(await running).toMatchObject({ kind: "started" });
    panel.render();
    expect(panel.value.values.distance).toBe(typed);
  });

  it("stops the run of its own step, also from there on, with what is wrong", async () => {
    await type();
    expect(await runner.value.runNode("a")).toEqual({ kind: "save_failed", message: WRONG });
    expect(await runner.value.start({ fromStepId: "a", members: ["a", "b"] })).toEqual({ kind: "save_failed", message: WRONG });
    expect(w.calls.filter((call) => call.method === "POST")).toEqual([]);
  });

  it("is named with what is wrong where no other step can run", async () => {
    await type();
    const asking = flow.value.askRun(null); await w.settle();
    const steps = [{ stepId: "b", runs: false, changed: false, stoppedBy: "input_stopped", stoppedReason: null }, { stepId: "a", runs: false, changed: false, stoppedBy: "held_back", stoppedReason: HELD_REASON }];
    const refusal = { code: "no_step_can_run", message: `No step can run, so nothing started. The first is "near" (Buffer): ${HELD_REASON}` };
    w.pending("POST", RUNS)[0].ok({ plan: { kind: "run_all", wide: true, members: ["b", "a"], steps, refusal }, editRevision: "one" });
    await asking; flow.render();
    expect(flow.value.refusal?.message).toBe(`No step can run, so nothing started. The first is "near" (Buffer): The change typed for this step is not saved. ${WRONG}`);
  });

  it("holds its step back from Run all, in the question and in the run", async () => {
    const panel = await type();
    const asking = flow.value.askRun(null); await w.settle();
    const plans = w.pending("POST", RUNS);
    expect(plans[0].body).toEqual({ plan: true, heldBack: ["a"] });
    const steps = [{ stepId: "a", runs: false, changed: false, stoppedBy: "held_back", stoppedReason: "Held." }, { stepId: "b", runs: true, changed: false, stoppedBy: null, stoppedReason: null }];
    plans[0].ok({ plan: { kind: "run_all", wide: true, members: ["a", "b"], steps, refusal: null }, editRevision: "one" });
    await asking; flow.render();
    // The question says what is wrong with the value, which the server does not know.
    expect(flow.value.confirm?.plan.steps?.map((step) => step.stoppedReason)).toEqual([`The change typed for this step is not saved. ${WRONG}`, null]);
    const confirming = flow.value.confirmRun(); await w.settle();
    const starts = w.pending("POST", RUNS);
    expect(starts).toHaveLength(1);
    expect(starts[0].body).toEqual({ members: ["a", "b"], stopped: ["a"], heldBack: ["a"] });
    starts[0].ok(started("run_all"));
    await confirming; flow.render(); panel.render();
    expect([flow.value.confirm, flow.value.refusal]).toEqual([null, null]);
    expect(panel.value.values.distance).toBe(typed);
  });

  it("is held back after its panel is closed too, and is back in the field when it opens", async () => {
    const panel = await type();
    panel.unmount(); cleanups.pop();
    const running = runner.value.start({ members: ["a", "b"] }); await w.settle();
    expect(w.pending("POST", RUNS)[0].body).toEqual({ members: ["a", "b"], heldBack: ["a"] });
    w.pending("POST", RUNS)[0].ok(started("run_all")); await running;
    expect(panelOf().value.values.distance).toBe(typed);
  });
});

it("holds a step back too whose change the server could not check in time, with the server's words", async () => {
  const slow = "The query exceeded the 30s timeout. Narrow it down.";
  const panel = panelOf(); panel.value.set("distance", 7, true); panel.render();
  const flushed = runner.value.flushPanel();
  w.pending("PATCH", "/api/recipes/w/steps/a")[0].refuse(422, "query_timeout", slow);
  await flushed; panel.render();
  expect(await runner.value.runNode("a")).toEqual({ kind: "save_failed", message: slow });
  const running = runner.value.start({ members: ["a", "b"] }); await w.settle();
  expect(w.pending("POST", RUNS)[0].body).toEqual({ members: ["a", "b"], heldBack: ["a"] });
  w.pending("POST", RUNS)[0].ok(started("run_all")); await running;
});

it("is known to the assistant as long as it is not saved", async () => {
  const held = new HookHarness(() => useHeldBackSteps()); cleanups.push(() => held.unmount());
  expect(held.value).toEqual([]);
  const panel = typedWrong(); held.render();
  expect(held.value).toEqual(["a"]);
  panel.value.set("distance", 20, true); panel.render(); panel.value.setInvalid(null); panel.render();
  const saved = runner.value.flushPanel(); await w.settle();
  w.pending("PATCH", "/api/recipes/w/steps/a")[0].ok({ step: stepOf("a", { distance: 20 }), applied: "active" }); await saved; held.render();
  expect(held.value).toEqual([]);
});

it("runs everything again once the value is right", async () => {
  const panel = typedWrong();
  panel.value.set("distance", 20, true); panel.render(); panel.value.setInvalid(null); panel.render();
  const running = runner.value.start({ members: ["a", "b"] }); await w.settle();
  w.pending("PATCH", "/api/recipes/w/steps/a")[0].ok({ step: stepOf("a", { distance: 20 }), applied: "active" }); await w.settle();
  expect(w.pending("POST", RUNS)[0].body).toEqual({ members: ["a", "b"] });
  w.pending("POST", RUNS)[0].ok(started("run_all"));
  expect(await running).toMatchObject({ kind: "started" });
});

it("asks again when a value turns out wrong between the question and the start", async () => {
  const asking = flow.value.askRun(null); await w.settle();
  w.pending("POST", RUNS)[0].ok({ plan: { kind: "run_all", wide: true, members: ["a", "b"] }, editRevision: "one" });
  await asking; flow.render();
  await refusedByServer();
  const confirming = flow.value.confirmRun(); await w.settle();
  const again = w.pending("POST", RUNS);
  expect(again.map((call) => call.body)).toEqual([{ plan: true, heldBack: ["a"] }]);
  again[0].ok({ plan: { kind: "run_all", wide: true, members: ["a", "b"] }, editRevision: "one" });
  await confirming; flow.render();
  expect(flow.value.confirm).toMatchObject({ notice: "The workflow changed while saving. Check the run again." });
});

it("starts exactly the steps the question said would run, and asks again when the server says they are others", async () => {
  const wrong = { stepId: "a", runs: false, changed: false, stoppedBy: "table_not_found", stoppedReason: "No such table." }, fine = { ...wrong, runs: true, stoppedBy: null, stoppedReason: null };
  const plan = (first: object) => ({ plan: { kind: "run_all", wide: true, members: ["a", "b"], steps: [first, { ...fine, stepId: "b" }], refusal: null }, editRevision: "one" });
  const asking = flow.value.askRun(null); await w.settle();
  w.pending("POST", RUNS)[0].ok(plan(wrong));
  await asking; flow.render();
  const confirming = flow.value.confirmRun(); await w.settle();
  const [start] = w.pending("POST", RUNS);
  expect(start.body).toEqual({ members: ["a", "b"], stopped: ["a"] });
  start.refuse(409, "plan_changed", "What it would run changed.");
  await w.settle();
  w.pending("POST", RUNS)[0].ok(plan(fine));
  await confirming; flow.render();
  expect(flow.value.confirm).toMatchObject({ notice: "What it would run changed.", plan: { steps: [{ stepId: "a", runs: true }, { stepId: "b", runs: true }] } });
});

it.each([["a save the server never answered", 500, "internal"], ["a workflow this person may no longer change", 403, "forbidden"]])("still starts nothing over %s", async (_, status, code) => {
  const edit = editor.edit("a", { distance: 20 });
  w.pending("PATCH", "/api/recipes/w/steps/a")[0].refuse(status, code, "Not saved.");
  if (status === 500) await w.unchanged("w");
  await edit;
  expect(await runner.value.runNode("b")).toMatchObject({ kind: "save_failed" });
  expect(await runner.value.start({})).toMatchObject({ kind: "save_failed" });
  expect(w.calls.filter((call) => call.method === "POST")).toEqual([]);
});

it("leaves a stored wrong value to the server, which stops only its step", async () => {
  // Nothing was typed here: the panel only shows what somebody saved.
  const panel = panelOf(); panel.value.setInvalid(WRONG); panel.render();
  const running = runner.value.runNode("b"); await w.settle();
  w.pending("POST", "/api/recipes/w/steps/b/run")[0]?.ok(started("single"));
  expect(await running).toMatchObject({ kind: "started" });
});
