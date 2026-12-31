import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";
import { PLAIN_REFUSAL, viewerWords } from "@/lib/refusal-words";
import { CanvasNotices } from "./CanvasNotices";
import { CanvasPane } from "./CanvasPane";
import { CanvasSaveStatus } from "./CanvasSaveStatus";
import { CanvasStage } from "./CanvasStage";
import { HeaderHistory } from "./HeaderHistory";
import { RunDock, RunWords } from "./RunDock";
import { RunSection } from "./RunSection";
import { canvasLock } from "./use-canvas-lock";
import { useViewOnlyReason, ViewOnly } from "./view-only";
import type { WorkflowRunner } from "./use-workflow-run";
import { TemplateCanvas } from "./template-canvas";
import { WorkflowFactsProvider, type WorkflowFacts } from "./workflow-facts";
import type { WorkflowAssistant } from "./WorkflowAssistantHost";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

/**
 * The workflow canvas for a Viewer: the drawn view-only canvas. The lock is
 * engaged with no way to unlock it, the editing controls are gone (Undo,
 * Redo, Arrange, the note tool, the lock, Add data, Run), a "View only"
 * chip stands where the save status appears, and the view interactions
 * stay (zoom, fit, the view toggle, the minimap). An Editor's canvas is the
 * shipped one.
 */

const runner = {
  state: { active: null, phase: "idle", ended: null, readFailure: null, overlaid: false },
  cancel: async () => {},
} as unknown as WorkflowRunner;
const door = { open: false, toggle: () => {}, band: "none" } as unknown as WorkflowAssistant;

function asViewer(node: React.ReactNode, viewOnly = true, runs?: boolean) {
  return renderToStaticMarkup(
    <ViewOnly value={viewOnly} runs={runs}>
      <ReactFlowProvider>{node}</ReactFlowProvider>
    </ViewOnly>,
  );
}

describe("the view-only canvas", () => {
  it("says the API's own refusal as the reason nothing edits, to whom it says it", () => {
    const Reason = () => useViewOnlyReason();
    const reason = (over: Partial<WorkflowFacts> = {}, viewOnly = true, template = false) => asViewer(
      <TemplateCanvas value={template ? { read: () => Promise.reject(new Error("unused")), pane: null } : null}>
        <WorkflowFactsProvider value={facts(over)}><Reason /></WorkflowFactsProvider>
      </TemplateCanvas>, viewOnly);
    expect(reason()).toBe("You are a Viewer here, so you can look but not change.");
    expect(reason({ ownerDeactivated: true })).toBe("Ilse’s account is deactivated, so nobody can change this workflow.");
    expect(reason({}, true, true)).toBe(PLAIN_REFUSAL);
    expect(reason({}, false)).toBe("");
  });

  it("holds the lock engaged with no unlock for a Viewer, and leaves the lock the Editor's to toggle", () => {
    expect(canvasLock(viewerWords(), false)).toEqual({ locked: true, reason: viewerWords(), canToggle: false });
    expect(canvasLock(viewerWords(), true)).toEqual({ locked: true, reason: viewerWords(), canToggle: false });
    expect(canvasLock(null, false)).toEqual({ locked: false, reason: null, canToggle: true });
    expect(canvasLock(null, true).canToggle).toBe(true);
  });

  it("keeps the view controls on the stage and drops Arrange, the note tool and the lock", () => {
    const stage = (viewOnly: boolean) => asViewer(
      <CanvasStage view="full" onView={() => {}} onArrange={() => {}} canArrange onNoteTool={() => {}}
        onMinimap={() => {}} onLock={() => {}} locked={viewOnly} />,
      viewOnly,
    );
    const viewer = stage(true);
    for (const kept of ["Zoom in", "Zoom out", "Fit to view", "data-minimap-toggle"]) expect(viewer).toContain(kept);
    expect(viewer).not.toContain("data-arrange");
    expect(viewer).not.toContain("data-note-tool");
    expect(viewer).not.toContain("data-lock");
    const editor = stage(false);
    expect(editor).toContain("data-arrange");
    expect(editor).toContain("data-note-tool");
    expect(editor).toContain("data-lock");
  });

  it("offers no unlock in the notices", () => {
    const viewer = asViewer(<CanvasNotices notice={null} locked onUnlock={() => {}} />);
    expect(viewer).not.toContain("data-unlock");
    expect(viewer).not.toContain("unlock");
    expect(asViewer(<CanvasNotices notice={null} locked onUnlock={() => {}} />, false)).toContain("data-unlock");
  });

  const facts = (over: Partial<WorkflowFacts> = {}): WorkflowFacts => ({
    id: "w", name: "Weekly", owner: { name: "Ilse Brandt", sqlName: "ilse_brandt" }, reader: "mara_vogel", ownerDeactivated: false,
    operations: [], drafts: null, newName: null, later: undefined, askLater: () => {}, ...over,
  });
  const status = (over?: Partial<WorkflowFacts>, runs = false, viewOnly = true) =>
    asViewer(<WorkflowFactsProvider value={facts(over)}><CanvasSaveStatus /></WorkflowFactsProvider>, viewOnly, runs);

  it("stands a View only chip where the save status appears, with the way to an own copy", () => {
    expect(status()).toContain("View only");
    expect(status()).toContain("Make a copy");
    expect(status({}, true, false)).not.toContain("View only");
    expect(status({}, true, false)).not.toContain("Make a copy");
  });

  it("says why nobody can change it while its owner's account is deactivated, and that it still runs only to whoever may run it", () => {
    const frozen = status({ ownerDeactivated: true }, true);
    expect(frozen).toContain("Read-only for now");
    expect(frozen).toContain("Ilse’s account is deactivated, so nobody can change this workflow. An admin can turn the account back on. You can still run it.");
    expect(frozen).toContain("Make a copy");
    expect(frozen).not.toContain("View only");
    expect(status({ ownerDeactivated: true })).not.toContain("You can still run it.");
  });

  it("leaves a template's page its own Make a copy", () => {
    const template = asViewer(<TemplateCanvas value={{ read: () => Promise.reject(new Error("unused")), pane: null }}><CanvasSaveStatus /></TemplateCanvas>);
    expect(template).toContain("View only");
    expect(template).not.toContain("Make a copy");
  });

  it("drops Add data and the lock's banner from the pane, keeping its sources and tools", () => {
    const pane = (viewOnly: boolean) => asViewer(
      <CanvasPane graph={{ members: [], edges: [], presentSourceCount: 0 }} tables={[]} operations={[]}
        onAddTool={() => {}} onAddSource={() => {}} onAddData={() => {}} isOverCanvas={() => false}
        lockReason={viewOnly ? viewerWords() : null} />,
      viewOnly,
    );
    const viewer = pane(true);
    expect(viewer).toContain("Sources");
    expect(viewer).toContain("Tools");
    expect(viewer).not.toContain("Add data");
    expect(viewer).not.toContain("data-pane-locked");
    expect(pane(false)).toContain("Add data");
  });

  it("drops Run all from the header's run chrome", () => {
    const dock = (viewOnly: boolean) => asViewer(
      <RunDock runner={runner} onRunAll={() => {}} />, viewOnly);
    expect(dock(true)).not.toContain("data-run-action");
    expect(dock(false)).toContain("data-run-action");
  });

  it("keeps Run all on a frozen workflow's view-only canvas for whoever may still run it", () => {
    const dock = asViewer(<RunDock runner={runner} onRunAll={() => {}} />, true, true);
    expect(dock).toContain("data-run-action");
  });

  it("has nothing to run on an empty workflow, and says so on the button", () => {
    const dock = (empty: boolean) => asViewer(<RunDock runner={runner} onRunAll={() => {}} empty={empty} />, false);
    expect(dock(true)).toContain('disabled=""');
    expect(dock(true)).toContain("Nothing to run yet. Add a node first.");
    expect(dock(false)).not.toContain("disabled");
    expect(dock(false)).not.toContain("Nothing to run");
  });

  it("tells a Viewer how a run goes", () => {
    const going = { ...runner, state: { ...runner.state, phase: "running", active: { id: "r", outcome: null, members: [{ state: "succeeded" }, { state: "running" }] } } } as unknown as WorkflowRunner;
    expect(asViewer(<RunWords runner={going} />).replace(/<[^>]+>/g, "")).toBe("Running · 1 of 2 done");
  });

  it("drops Undo and Redo from the header and keeps the assistant's door", () => {
    const history = { canUndo: true, canRedo: false, reason: null, off: null, press: () => {}, seal: () => {} };
    const viewer = asViewer(<HeaderHistory history={history} assistant={door} />);
    expect(viewer).not.toContain("data-undo");
    expect(viewer).not.toContain("data-redo");
    expect(viewer).toContain("Assistant");
    const editor = asViewer(<HeaderHistory history={history} assistant={door} />, false);
    expect(editor).toContain("data-undo");
    expect(editor).toContain("data-redo");
  });

  it("drops a node's Run section", () => {
    const member = { id: "s1", kind: "node", step: { id: "s1", output: null } } as never;
    expect(asViewer(<RunSection member={member} graph={{ members: [], edges: [], presentSourceCount: 0 }} />)).toBe("");
  });
});
