import { expect, it } from "vitest";
import { markUnsavedNodes, savedPosition, withLandings, withOpeningPositions } from "./unsaved-layout";
import type { FlowNode, ReadFlowEdge } from "./to-flow";
import type { LayoutRead } from "./placement";
import { unsavedChanges } from "./unsaved-changes";
import type { WorkflowStep } from "../workflow-model";

it("marks only moved members and edited notes while preserving a ghost's saved coordinates", () => {
  const note = { id: "note", text: "saved", x: 30, y: 40, w: 200, h: 100, color: "yellow" as const };
  const layout: LayoutRead = { steps: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, sources: {}, notes: [note], updatedAt: null };
  const nodes = [
    { id: "a", type: "badge", position: { x: 10, y: 20 }, data: { member: { kind: "node" } } },
    { id: "b", type: "badge", position: { x: 3, y: 4 }, data: { member: { kind: "node" } } },
    { id: "note:note", type: "note", position: { x: 30, y: 40 }, data: { note: { ...note, text: "keep this text" } } },
  ] as FlowNode[];
  const marked = markUnsavedNodes(nodes, layout, [{ id: "a", kind: "step", name: "A", facts: ["Moved."] }, { id: "note", kind: "note", name: "Note", facts: ["New text."] }]);
  expect(marked[0].data).toMatchObject({ unsavedPosition: true, unsaved: true });
  expect(marked[1].data).toMatchObject({ unsavedPosition: false, unsaved: false });
  expect(marked[2].data).toMatchObject({ unsaved: true });
  expect(savedPosition(marked[0], layout)).toEqual({ x: 1, y: 2 });
  expect(marked[0].position).toEqual({ x: 10, y: 20 });
  expect(markUnsavedNodes(nodes, null, [])).toBe(nodes);
});

const step = (id: string, x: number, y: number) => ({ id, type: "badge", position: { x, y }, data: { member: { kind: "node", id } } }) as FlowNode;
const table = (name: string, x: number, y: number) => ({ id: `src:${name}`, type: "source", position: { x, y }, data: { member: { kind: "source", id: `src:${name}`, name } } }) as FlowNode;
const line = (from: string, to: string) => ({ id: `${from}>${to}`, source: from, target: to, data: { edge: { id: `${from}>${to}`, from, to, time: "present" } } }) as ReadFlowEdge;
const steps = ["a", "b"].map((id) => ({ id, operation: id, parameters: {}, proposedParameters: null, output: null, reads: [] })) as unknown as WorkflowStep[];
/** What the page says is unsaved, from the layout the server took last. */
const said = (accepted: Partial<LayoutRead>, opening: FlowNode[], nodes: FlowNode[], edges: ReadFlowEdge[] = []) => {
  const layout = withLandings(withOpeningPositions({ steps: {}, sources: {}, notes: [], updatedAt: "then", ...accepted }, opening, edges), nodes, edges);
  return unsavedChanges({ nodes, layout, steps, operations: [] }).map((c) => [c.name, ...c.facts]);
};

it("counts the refused place of a step that was just added, and not the place the canvas gave to somebody else's", () => {
  const accepted = { steps: { a: { x: 0, y: 0 } } }, opening = [step("a", 0, 0)], edges = [line("a", "b")];
  const landed = withLandings({ steps: accepted.steps, sources: {}, notes: [], updatedAt: "then" }, [step("a", 0, 0), step("b", 0, 0)], edges).steps.b;
  expect(said(accepted, opening, [step("a", 0, 0), step("b", landed.x, landed.y)], edges)).toEqual([]);
  expect(said(accepted, opening, [step("a", 0, 0), step("b", landed.x + 40, landed.y + 320)], edges)).toEqual([["b", "Moved."]]);
});

it("does not list a table that was taken off and saved, and lists one whose removal was refused", () => {
  const opening = [step("a", 0, 0), table("roads", 0, 300)];
  expect(said({ steps: { a: { x: 0, y: 0 } } }, opening, [step("a", 0, 0)])).toEqual([]);
  expect(said({ steps: { a: { x: 0, y: 0 } }, sources: { roads: { x: 0, y: 300 } } }, opening, [step("a", 0, 0)])).toEqual([["roads", "Removed."]]);
});

it("takes the opening's place for a table a step reads, which no layout may hold yet", () => {
  const opening = [step("a", 300, 0), table("roads", 0, 0)], edges = [line("src:roads", "a")];
  expect(said({}, opening, opening, edges)).toEqual([]);
  expect(said({}, opening, [step("a", 300, 0), table("roads", 20, 0)], edges)).toEqual([["roads", "Moved."]]);
  // One a new step reads came with the step; one nothing reads was put there.
  expect(said({ steps: { a: { x: 300, y: 0 } } }, [opening[0]], [step("a", 300, 0), table("lakes", 9, 9)])).toEqual([["lakes", "Added."]]);
});
