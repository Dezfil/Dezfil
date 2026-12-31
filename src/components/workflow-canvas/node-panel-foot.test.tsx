import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { OPERATIONS } from "@/lib/operations/catalog";
import { buffer, stepOf } from "./canvas-fixtures";
import { canvasGraph, type NodeMember } from "./graph";
import { NodePanel } from "./NodePanel";
import { RunActionsProvider } from "./RunActionsProvider";
import { RunContext } from "./run-context";
import type { StartOutcome, WorkflowRunner } from "./use-workflow-run";
import { ViewOnly } from "./view-only";
import { WorkflowStatesProvider, type WorkflowStates } from "./workflow-states";

/**
 * The node panel's parts and its foot, on a workflow of four steps: `a` is
 * read by `b`, `b` by `c`, and `d` stands alone. The parts scroll, the foot
 * does not: the run buttons, why they are held and why a run was refused
 * are in it, and Remove node is not.
 */

vi.mock("./use-panel-draft", () => ({
  usePanelDraft: ({ effective }: { effective: Record<string, unknown> }) =>
    ({ values: effective, refusals: {}, set: vi.fn(), discard: vi.fn(), sent: effective, setInvalid: vi.fn() }),
}));
vi.mock("../builder/drawer/use-dry-run", async (original) => ({
  ...(await original<typeof import("../builder/drawer/use-dry-run")>()),
  useDryRun: () => ({ state: "checking" }),
}));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null, tableSubject: () => null }));

const WRITTEN = [buffer("a", "roads"), buffer("b", "a"), buffer("c", "b"), buffer("d", "roads")];
const IDLE = { runs: [], active: null, phase: "idle", ended: null, readFailure: null, overlaid: false };

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

async function open(id: string, over: { state?: object; answer?: StartOutcome; output?: boolean; runs?: boolean; run?: Partial<WorkflowStates["run"]> } = {}) {
  const steps = WRITTEN.map((w, i) => stepOf(w, i, over.output ? { output: { id: `t_${w.id}`, name: w.id } } : {}));
  const graph = canvasGraph({ steps, layout: { steps: {}, sources: {} }, tables: [], operations: OPERATIONS });
  const runNode = vi.fn(async () => over.answer ?? ({ kind: "nothing_to_run" } as StartOutcome));
  const runner = { state: { ...IDLE, ...over.state }, runNode } as unknown as WorkflowRunner;
  const onRunFrom = vi.fn();
  const states: WorkflowStates = { whisper: null, failedSave: null, failedRename: null,
    run: { refusal: null, dismiss: () => {}, look: async () => true, failure: null, ...over.run } };
  const host = (children: ReactNode) => (
    <ViewOnly value={false} runs={over.runs ?? true}>
      <WorkflowStatesProvider value={states}>
        <RunContext.Provider value={runner}>
          <RunActionsProvider runner={runner} onRunFrom={onRunFrom}>{children}</RunActionsProvider>
        </RunContext.Provider>
      </WorkflowStatesProvider>
    </ViewOnly>
  );
  await form.render(host(
    <NodePanel recipeId="w" member={graph.members.find((m) => m.id === id) as NodeMember} graph={graph}
      operations={OPERATIONS} tables={[]} onClose={() => {}} onRemove={() => {}} />,
  ));
  return { runNode, onRunFrom };
}
const foot = () => form.one("[data-run-section]");
const alerts = () => foot().querySelectorAll('[role="alert"]').map((a) => a.textContent);
const footButtons = () => foot().querySelectorAll("button").map((b) => b.textContent.trim());

describe("the node panel's parts", () => {
  it("are Inputs, Parameters and Output, each under its own name", async () => {
    await open("a");
    const body = form.one("[data-node-panel]").querySelectorAll("section").map((s) => s.getAttribute("aria-label"));
    expect(body).toEqual(["Inputs", "Parameters", "Output", "Run"]);
    expect(form.all("h4").map((h) => h.textContent)).toEqual(["Inputs", "Parameters", "Output", "Preview"]);
  });

  it("are locked from the press on Run, those of a step it does not run not", async () => {
    const locked = () => form.all("fieldset").map((part) => part.disabled);
    await open("a", { state: { asked: ["a"], phase: "idle" } });
    expect(locked()).toEqual([true, true, true]);
    await open("a", { state: { asked: "all", phase: "idle" } });
    expect(locked()).toEqual([true, true, true]);
    await open("a", { state: { asked: ["b", "c"], phase: "idle" } });
    expect(locked()).toEqual([false, false, false]);
  });

  it("say what an input is for and nothing of the kinds it takes, which the picker says of what it refuses", async () => {
    await open("a");
    expect(form.all("[data-accepts]")).toHaveLength(0);
    expect(form.one('[aria-label="Inputs"]').textContent).toContain(OPERATIONS.find((o) => o.id === "buffer")!.inputs[0].description);
  });
});

describe("the node panel's foot", () => {
  it("holds the run buttons, neither of them the page's first action, outside what scrolls", async () => {
    await open("a");
    expect(footButtons()).toEqual(["Run this node", "Run from here"]);
    expect(foot().querySelectorAll("button").map((b) => b.getAttribute("data-variant"))).toEqual(["secondary", "secondary"]);
    expect(foot().parentNode).toBe(form.one("[data-node-panel]"));
    // Remove node stays at the end of what scrolls, after Output.
    const removal = form.one("[data-remove-node]");
    expect(foot().querySelectorAll("[data-remove-node]")).toHaveLength(0);
    expect(removal.closest("section")).toBeNull();
    await open("a", { output: true });
    expect(footButtons()).toEqual(["Run again", "Run from here"]);
  });

  it("says on hover how many nodes Run from here also runs, and offers it only where there is one", async () => {
    await open("a");
    expect(form.one("[data-run-from]").getAttribute("title")).toBe("Also runs the 2 nodes after it.");
    await open("b");
    expect(form.one("[data-run-from]").getAttribute("title")).toBe("Also runs the 1 node after it.");
    expect(foot().textContent).not.toContain("after it");
    await open("d");
    expect(footButtons()).toEqual(["Run this node"]);
  });

  it("starts the node alone, or hands the node on to run from it", async () => {
    const { runNode, onRunFrom } = await open("a");
    await form.press(form.one("[data-run-node]"));
    expect(runNode).toHaveBeenCalledWith("a");
    await form.press(form.one("[data-run-from]"));
    expect(onRunFrom).toHaveBeenCalledWith({ id: "a", label: "Buffer · a" });
  });

  it("says why it is held while a run is in flight", async () => {
    await open("a", { state: { active: { id: "r", outcome: null, members: [] }, phase: "running" } });
    expect(foot().querySelectorAll("button").map((b) => b.disabled)).toEqual([true, true]);
    expect(foot().textContent).toContain("A run is in flight. Cancel it, or wait for it, to run again.");
    await open("a");
    expect(foot().querySelectorAll("button").map((b) => b.disabled)).toEqual([false, false]);
    expect(foot().textContent).not.toContain("in flight");
  });

  it("keeps the refusal of a run started here until it is dismissed", async () => {
    const { runNode } = await open("a", { answer: { kind: "refused", code: "operation_queue_full", message: "Too many operations are already queued.", retryable: true } });
    await form.press(form.one("[data-run-node]"));
    expect(alerts()).toEqual(["Too many operations are already queued."]);
    await form.press(form.button("Try again"));
    expect(runNode).toHaveBeenCalledTimes(2);
    await form.press(form.button("Dismiss"));
    expect(alerts()).toEqual([]);
  });

  it("looks for a run whose start got no answer, and never starts it a second time", async () => {
    const look = vi.fn(async () => true);
    const { runNode } = await open("a", { run: { look }, answer: { kind: "refused", code: "unconfirmed_start", message: "unused", retryable: false } });
    await form.press(form.one("[data-run-node]"));
    expect(alerts()).toEqual(["Couldn’t confirm that the run started. It may be running. Look again before you start another."]);
    expect(footButtons()).toEqual(["Look again", "Dismiss", "Run this node", "Run from here"]);
    await form.press(form.button("Look again"));
    expect(look).toHaveBeenCalledTimes(1);
    expect(runNode).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual(["No run is going right now. The steps show their last results."]);
  });

  it("says why Run from here did not start, on the node it was pressed on and no other", async () => {
    const dismiss = vi.fn(), retry = vi.fn();
    const refusal = { code: "internal", message: "An unexpected server error occurred.", retry, from: "b" };
    await open("a", { run: { refusal, dismiss } });
    expect(alerts()).toEqual([]);
    await open("b", { run: { refusal, dismiss } });
    expect(alerts()).toEqual(["An unexpected server error occurred."]);
    await form.press(form.button("Try again"));
    expect(retry).toHaveBeenCalledTimes(1);
    await form.press(form.button("Dismiss"));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("says why the run asked for last did not start, whichever of the two it was", async () => {
    const full: StartOutcome = { kind: "refused", code: "operation_queue_full", message: "Too many operations are already queued.", retryable: true };
    const { onRunFrom } = await open("a", { answer: full });
    await form.press(form.one("[data-run-node]"));
    expect(alerts()).toEqual(["Too many operations are already queued."]);
    await form.press(form.one("[data-run-from]"));
    expect(onRunFrom).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual([]);
    // Its answer was lost: the panel looks, and does not offer the old retry.
    const dismiss = vi.fn(), lost = { code: "unconfirmed_start", message: "unused", retry: null, from: "a" };
    await open("a", { answer: full, run: { refusal: lost, dismiss } });
    expect(footButtons()).toEqual(["Look again", "Dismiss", "Run this node", "Run from here"]);
    await form.press(form.one("[data-run-node]"));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(alerts()).toEqual(["Too many operations are already queued."]);
  });

  it("drops the refusal when a run is under way", async () => {
    const answer: StartOutcome = { kind: "refused", code: "operation_queue_full", message: "Too many operations are already queued.", retryable: true };
    await open("a", { answer });
    await form.press(form.one("[data-run-node]"));
    expect(alerts()).toHaveLength(1);
    await open("a", { answer, state: { active: { id: "r", outcome: null, members: [] }, phase: "running" } });
    expect(alerts()).toEqual([]);
  });

  it("is not there for whoever runs nothing", async () => {
    await open("a", { runs: false });
    expect(form.all("[data-run-section]")).toHaveLength(0);
    expect(form.all("[data-run-node]")).toHaveLength(0);
  });
});
