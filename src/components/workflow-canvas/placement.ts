import type { LayoutNote } from "@/lib/metadata/recipe-layouts";
import { readKey } from "../workflow-producers";
import { arrangeByDependency, type Positions } from "./arrange";
import type { CanvasGraph } from "./graph";
import { landTiles } from "./landing";

export type { LayoutNote };

/**
 * Where the members open: a written layout places every member it names,
 * and one it does not name lands in the column after what it reads. A
 * layout that places none of them, unwritten or holding notes alone, gets
 * the dependency arrangement, in memory. Nothing here writes; the
 * coordinator does, on a completed move or Arrange.
 */

export interface LayoutRead {
  editRevision?: string;
  steps: Record<string, { x: number; y: number }>;
  sources: Record<string, { x: number; y: number }>;
  /** The notes as stored, in the document's order. */
  notes: LayoutNote[];
  updatedAt: string | null;
}

/** The places a written layout holds for the graph's members, by member. */
export function savedPlaces(graph: CanvasGraph, layout: LayoutRead): Positions {
  if (layout.updatedAt === null) return {};
  const sourceAt = new Map(Object.entries(layout.sources).map(([name, p]) => [readKey(name), p]));
  const places: Positions = {};
  for (const m of graph.members) {
    const at = m.kind === "node" ? layout.steps[m.id] : sourceAt.get(readKey(m.name));
    if (at) places[m.id] = { x: at.x, y: at.y };
  }
  return places;
}

export function initialPositions(graph: CanvasGraph, layout: LayoutRead): Positions {
  const saved = savedPlaces(graph, layout);
  if (Object.keys(saved).length === 0) return arrangeByDependency(graph.members, graph.edges);
  return { ...saved, ...landTiles(graph.members.filter((m) => !saved[m.id]), graph.edges, saved) };
}
