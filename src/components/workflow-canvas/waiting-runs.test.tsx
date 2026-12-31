import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { buffer, stepOf } from "./canvas-fixtures";
import { canvasGraph, type NodeMember } from "./graph";
import { RemovalDialog } from "./RemovalDialog";
import { RunActionsContext, RunContext, type RunActions } from "./run-context";
import { RunCards } from "./RunCards";
import { RunConfirmDialog } from "./RunConfirmDialog";
import { RunDock } from "./RunDock";
import { RunSection } from "./RunSection";
import type { WorkflowRunner } from "./use-workflow-run";
import { ViewOnly } from "./view-only";
import { WorkflowDocument } from "./workflow-document";
import { WorkflowFactsProvider, type WorkflowFacts } from "./workflow-facts";
import { WorkflowStatesProvider } from "./workflow-states";
import { CanvasRecoveryContext } from "./WorkflowRecovery";

/** The runs of a workflow that waits for a reload: nothing starts one, from
 * the header, a node's panel, a refusal or a question that is already open,
 * and each says why. A run that is under way can still be stopped. */

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>, document: WorkflowDocument;
beforeEach(() => {
  host = installDomHost();
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  document = new WorkflowDocument("w");
  document.recipe = { lastChangedAt: "2026-12-29T09:00:00.000Z", lastChangedBy: { name: "Lena Roth", sqlName: "lena_roth" } } as never;
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });

const WAITS = "Reload the workflow to change it. Jonas saved a newer version of this workflow.";
const facts: WorkflowFacts = { id: "w", name: "Weekly", owner: null, reader: "mara_vogel", ownerDeactivated: false, operations: [], drafts: null, newName: null,
  later: { lastChangedAt: "2026-12-29T10:00:00.000Z", lastChangedBy: { name: "Jonas Weber", sqlName: "jonas_weber" } }, askLater: () => {} };
const start = vi.fn(), cancel = vi.fn();
const runner = (over: object = {}) => ({ state: { runs: [], active: null, phase: "idle", ended: null, readFailure: null, overlaid: false, ...over }, cancel }) as unknown as WorkflowRunner;
const WRITTEN = [buffer("a", "roads"), buffer("b", "a")];
const graph = canvasGraph({ steps: WRITTEN.map((w, i) => stepOf(w, i)), layout: { steps: {}, sources: {} }, tables: [], operations: OPERATIONS });
const member = graph.members.find((one) => one.id === "a") as NodeMember;

async function show(children: ReactNode, { run = runner(), refused = false } = {}) {
  const refusal = { code: "internal", message: "It failed.", retry: start };
  const actions: RunActions = { runNode: start, runFrom: start, refusalFor: () => (refused ? refusal : null), dismissRefusal: () => {} };
  await act(async () => root.render(
    <CanvasRecoveryContext.Provider value={{ document, recover: async () => {} }}><WorkflowFactsProvider value={facts}><ViewOnly value={false} runs>
      <WorkflowStatesProvider value={{ whisper: null, failedSave: null, failedRename: null, run: { refusal: refused ? refusal : null, dismiss: () => {}, look: async () => true, failure: null } }}>
        <RunContext.Provider value={run}><RunActionsContext.Provider value={actions}>{children}</RunActionsContext.Provider></RunContext.Provider>
      </WorkflowStatesProvider>
    </ViewOnly></WorkflowFactsProvider></CanvasRecoveryContext.Provider>));
}
const halt = () => act(async () => document.halt());
const button = (words: string) => host.document.querySelectorAll("button").find((one) => one.textContent.trim() === words)!;
const off = (...words: string[]) => words.map((one) => button(one).hasAttribute("disabled"));
const press = (words: string) => act(async () => button(words).click());
beforeEach(() => { start.mockClear(); cancel.mockClear(); });

it("starts nothing from the header or a node's panel, and says why", async () => {
  await show(<><RunDock runner={runner()} onRunAll={start} /><RunSection member={member} graph={graph} /></>);
  const words = ["Run all", "Run this node", "Run from here"];
  expect(off(...words)).toEqual([false, false, false]);
  await halt();
  expect(off(...words)).toEqual([true, true, true]);
  expect(words.map((one) => button(one).getAttribute("data-hint"))).toEqual(Array(3).fill(WAITS));
  for (const one of words) await press(one);
  expect(start).not.toHaveBeenCalled();
});

it("does not try a refused run again, on the canvas or in the panel", async () => {
  await show(<RunCards />, { refused: true });
  expect(off("Try again")).toEqual([false]);
  await halt();
  expect(off("Try again")).toEqual([true]);
  await show(<RunSection member={member} graph={graph} />, { refused: true });
  expect(off("Try again", "Dismiss")).toEqual([true, false]);
});

it("still stops a run that is under way", async () => {
  const active = { id: "r", outcome: null, members: [] };
  await show(<RunDock runner={runner({ active, phase: "running" })} onRunAll={start} />);
  await halt();
  expect(off("Cancel")).toEqual([false]);
  await press("Cancel");
  expect(cancel).toHaveBeenCalledOnce();
});

describe("a question that is already open", () => {
  it.each([
    ["about a run", "Run 1 node", "Cancel", <RunConfirmDialog key="run" plan={{ kind: "run_all" } as never} from={null} notice={null} busy={false} onConfirm={start} onClose={cancel}
      rows={[{ id: "a", label: "Buffer", dataset: "a", current: false, changed: false, stopped: null }]} />],
    ["about removing a node", "Remove", "Keep", <RemovalDialog key="remove" member={member} plan={{ state: "none", sentence: "It has no dataset." } as never} busy={false} onConfirm={start} onClose={cancel} />],
  ])("%s answers no more than no, and says why", async (_name, yes, no, dialog) => {
    await show(dialog);
    expect(off(yes, no)).toEqual([false, false]);
    expect(host.document.body.textContent).not.toContain(WAITS);
    await halt();
    expect(off(yes, no)).toEqual([true, false]);
    expect(host.document.body.textContent).toContain(WAITS);
    await press(yes); await press(no);
    expect(start).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });
});
