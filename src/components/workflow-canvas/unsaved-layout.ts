import type { Positions } from "./arrange";
import type { CanvasMember } from "./graph";
import { landTiles } from "./landing";
import type { LayoutRead } from "./placement";
import { isNoteNode, type FlowNode, type ReadFlowEdge } from "./to-flow";
import type { UnsavedChange } from "./unsaved-changes";

export function savedPosition(node: FlowNode, layout: LayoutRead) {
  if (isNoteNode(node)) return layout.notes.find(note => note.id === node.data.note.id);
  return node.data.member.kind === "source" ? layout.sources[node.data.member.name] : layout.steps[node.id];
}
/** The places and the notes as they stand on the canvas. */
export function layoutOnCanvas(nodes: readonly FlowNode[]): Pick<LayoutRead, "steps" | "sources" | "notes"> {
  const layout: ReturnType<typeof layoutOnCanvas> = { steps: {}, sources: {}, notes: [] };
  for (const node of nodes) {
    const at = { x: node.position.x, y: node.position.y };
    if (isNoteNode(node)) layout.notes.push({ ...node.data.note, ...at });
    else if (node.data.member.kind === "source") layout.sources[node.data.member.name] = at;
    else layout.steps[node.id] = at;
  }
  return layout;
}
/** Mark what the list of changes names, whatever changed about it: its
 * place, its settings, its text. A moved tile also shows where it was. */
export function markUnsavedNodes(nodes: FlowNode[], layout: LayoutRead | null, changes: readonly UnsavedChange[]): FlowNode[] {
  if (!layout) return nodes;
  const changed = new Set(changes.map(change => change.id));
  return nodes.map(node => {
    const saved = savedPosition(node, layout);
    const unsavedPosition = !saved || saved.x !== node.position.x || saved.y !== node.position.y;
    if (isNoteNode(node)) {
      return { ...node, data: { ...node.data, unsaved: changed.has(node.data.note.id) } };
    }
    return { ...node, data: { ...node.data, unsavedPosition, unsaved: changed.has(node.id) } } as FlowNode;
  });
}

/** The members some line comes from: a table among them stands on the
 * canvas for a step that reads it, and not because it was put there. */
const readFrom = (edges: readonly ReadFlowEdge[]) => new Set(edges.flatMap((edge) => (edge.data ? [edge.data.edge.from] : [])));

/** An unwritten arrangement still has a visible accepted opening position. A
 * table nothing reads is on the canvas by the layout alone, so where the
 * layout does not hold it, it was taken off, and the opening says nothing. */
export function withOpeningPositions(layout: LayoutRead, opening: readonly FlowNode[], edges: readonly ReadFlowEdge[]): LayoutRead {
  const steps = { ...layout.steps }, sources = { ...layout.sources }, read = readFrom(edges);
  for (const node of opening) {
    if (isNoteNode(node)) continue;
    if (node.data.member.kind === "node") steps[node.id] ??= node.position;
    else if (read.has(node.id)) sources[node.data.member.name] ??= node.position;
  }
  return { ...layout, steps, sources };
}

/** The layout with a place for every step, as a reload would show them: one
 * that came after the opening and has no saved place lands where the canvas
 * puts a step nobody placed. So a place that was refused is a change, and a
 * step another client added is none. */
export function withLandings(layout: LayoutRead, nodes: readonly FlowNode[], edges: readonly ReadFlowEdge[]): LayoutRead {
  const read = readFrom(edges), standing: Positions = {}, arriving: CanvasMember[] = [];
  for (const node of nodes) {
    if (isNoteNode(node)) continue;
    const at = savedPosition(node, layout);
    if (at) standing[node.id] = { x: at.x, y: at.y };
    else if (node.data.member.kind === "node" || read.has(node.id)) arriving.push(node.data.member);
  }
  if (!arriving.length) return layout;
  const landed = landTiles(arriving, edges.flatMap((edge) => (edge.data ? [edge.data.edge] : [])), standing);
  const steps = { ...layout.steps }, sources = { ...layout.sources };
  for (const member of arriving) (member.kind === "node" ? steps : sources)[member.kind === "node" ? member.id : member.name] = landed[member.id];
  return { ...layout, steps, sources };
}
