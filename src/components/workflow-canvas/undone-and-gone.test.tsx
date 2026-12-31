import { act, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "../testing/field-host";
import { layoutOf } from "./canvas-fixtures";
import { nothing } from "./canvas-history";
import { CanvasNotices } from "./CanvasNotices";
import { wire, type Wire } from "./fetch-wire";
import { LayoutSaveCoordinator, type LayoutSnapshot } from "./layout-save-coordinator";
import { useCanvasHistory, type CanvasHistory, type HistoryPorts } from "./use-canvas-history";
import { RecipeEditor } from "./use-recipe-edits";
import { WorkflowDocument } from "./workflow-document";
import { CanvasRecoveryContext } from "./WorkflowRecovery";

/**
 * Undo puts a moved step back on the screen at once, and says "Undone" once
 * the server has taken that. Of a workflow that somebody deleted meanwhile the
 * card tells, which says that nothing is saved: no word beside it says that
 * something was done.
 */

const GRAPH = { members: [], edges: [], presentSourceCount: 0 }, LAYOUT = "/api/recipes/w/layout";
const at = (x: number): LayoutSnapshot => ({ positions: { a: { x, y: 0 } }, notes: [] });

let w: Wire, page: ReturnType<typeof mountForm>, document: WorkflowDocument, history: CanvasHistory, shown: LayoutSnapshot;
const said: string[] = [];

function Canvas({ ports, edits }: { ports: { current: HistoryPorts }; edits: RecipeEditor }) {
  const made = useCanvasHistory({ id: "w", edits, graph: GRAPH, operations: [], ports });
  useEffect(() => { history = made; });
  return null;
}

beforeEach(async () => {
  w = wire(); vi.stubGlobal("fetch", w.fetch); said.length = 0;
  page = mountForm();
  document = new WorkflowDocument("w");
  document.accept({ ...layoutOf({ a: { x: 0, y: 0 } }), editRevision: "r1" });
  const layout = { ...layoutOf({ a: { x: 48, y: 0 } }), editRevision: "r1" };
  const saves = new LayoutSaveCoordinator("w", layout, { graph: GRAPH, onState() {}, lockReason: () => null, say() {} }, document);
  const edits = new RecipeEditor("w", { onAccepted() {}, onState() {} }, { lockReason: () => null, say() {} }, document);
  const ports: HistoryPorts = {
    positionOf: () => null, lockReason: null, say: (text) => said.push(text), failed() {}, recovered() {}, commitNoteEditor() {}, settleLayoutSave() {}, flushPanel: async () => null,
    snapshot: () => shown, applyPositions: (positions) => { shown = { ...shown, positions }; }, applyNotes() {}, writeBack: saves.restore, glideAndFit() {}, runWord: () => null, stored: () => ({}),
    dropNode() {}, placeNode() {}, freeName: (name) => name,
  };
  await page.render(<Canvas ports={{ current: ports }} edits={edits} />);
  shown = at(0); history.offer(shown, null);
  shown = at(48); await act(async () => history.offer(shown, { name: "move", by: "drag" }));
  await act(async () => history.press("undo"));
  await page.settle();
});
afterEach(() => { page.unmount(); vi.unstubAllGlobals(); });

describe("Undo of a moved step", () => {
  it("says it once the server has taken it", async () => {
    expect([shown.positions.a.x, said]).toEqual([0, []]);
    w.pending("PUT", LAYOUT)[0].ok({ layout: { ...layoutOf({ a: { x: 0, y: 0 } }), editRevision: "r2" } });
    await page.settle();
    expect(said).toEqual(["Undone: The node moved"]);
  });

  it("says nothing of a workflow that is gone: its card does", async () => {
    w.pending("PUT", LAYOUT)[0].refuse(404, "not_found", "No workflow has this id.");
    await page.settle();
    for (const each of w.calls.filter(({ answered }) => !answered)) each.refuse(404, "not_found", "No workflow has this id.");
    await page.settle();
    expect([document.stale, said]).toEqual([true, []]);
  });

  it("says it after a second where the server takes longer, and the word goes as the card comes", async () => {
    await vi.waitFor(() => expect(said).toEqual(["Undone: The node moved"]), { timeout: 3_000 });
    const notices = (tone?: "bad") => page.render(<CanvasRecoveryContext.Provider value={{ document, recover: async () => {} }}><CanvasNotices notice={{ text: "Words", tone }} locked={false} onUnlock={() => {}} /></CanvasRecoveryContext.Provider>);
    const words = () => page.all("[data-canvas-notice]").map((each) => each.textContent);
    await notices();
    expect(words()).toEqual(["Words"]);
    await act(async () => document.halt({ kind: "gone" }));
    expect(words()).toEqual([]);
    await notices("bad");
    expect(words()).toEqual(["Words"]);
  });

  it("leaves the word to a later press", async () => {
    await act(async () => history.press("undo"));
    await page.settle();
    w.pending("PUT", LAYOUT)[0].ok({ layout: { ...layoutOf({ a: { x: 0, y: 0 } }), editRevision: "r2" } });
    await page.settle();
    expect(said).toEqual([nothing("undo")]);
  });
});
