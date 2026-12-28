import type { Positions } from "./arrange";
import type { CanvasGraph } from "./graph";
import { landTiles } from "./landing";
import { initialPositions, savedPlaces, type LayoutRead } from "./placement";
import { flowNodes, isMemberNode, isNoteNode, type FlowNode } from "./to-flow";

/**
 * Where every member of a changed graph stands: one the canvas shows stays
 * where it is; a new one takes the placement the canvas gave it before any
 * read, or its saved place, or lands in a column. When nothing stays and
 * nothing was placed by hand, the page is in the state a fresh one opens
 * in and gets that arrangement.
 */
function standingPlaces(graph: CanvasGraph, layout: LayoutRead, shown: Positions, placements: Positions): Positions {
  const members = new Set(graph.members.map((m) => m.id));
  // A tile that leaves in this very change gives its place up.
  const staying = Object.fromEntries(Object.entries(shown).filter(([id]) => members.has(id)));
  if (Object.keys(staying).length === 0 && Object.keys(placements).length === 0) return initialPositions(graph, layout);
  // A placement whose member no read has brought yet is taken all the same.
  const standing = { ...savedPlaces(graph, layout), ...placements, ...staying };
  return { ...standing, ...landTiles(graph.members.filter((m) => !standing[m.id]), graph.edges, standing) };
}

/**
 * The nodes for a changed graph: existing members keep their positions,
 * their selection and a drag in hand, new ones get their place, gone ones
 * leave; the notes ride through unchanged. Pure; left `WorkflowCanvas` at
 * review, the file that round touched at this very call.
 */
export function reconcileNodes(
  current: FlowNode[],
  graph: CanvasGraph,
  layout: LayoutRead,
  /** Where a member added from the pane was dropped, before the layout says. */
  placements: Positions,
  /** A member to select once it exists (a pasted node). */
  select: string | null = null,
): FlowNode[] | null {
  // The notes are the canvas's own: they ride through unchanged.
  const noteNodes = current.filter(isNoteNode);
  const members = current.filter(isMemberNode);
  const have = new Map(members.map((n) => [n.id, n]));
  const places = standingPlaces(graph, layout, Object.fromEntries(members.map((n) => [n.id, n.position])), placements);
  const next = flowNodes(graph, places).map((n) => {
    const existing = have.get(n.id);
    if (!existing) return { ...n, selected: select === n.id };
    // The library's measured size rides along: a node rebuilt without it is
    // drawn hidden until re-measured, and its edges with it (the first
    // field run of: every edit's re-read emptied the canvas of edges). So
    // does a drag in hand: a running workflow is read again and again, and
    // a tile that forgot its drag would settle every line under the hand.
    return { ...n, position: existing.position, selected: select ? false : existing.selected, measured: existing.measured, dragging: existing.dragging };
  });
  const changed =
    next.length !== members.length ||
    next.some((n, i) => members[i]?.id !== n.id || have.get(n.id)?.data.member !== n.data.member) ||
    (select !== null && next.some((n) => n.id === select));
  return changed ? [...noteNodes, ...next] : null;
}

