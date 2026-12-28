import { readFileSync } from "node:fs";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { WorkflowStep } from "../workflow-model";
import { GRID, arrangeByDependency, type Positions } from "./arrange";
import { canvasGraph, type CanvasGraph, type LayoutInput } from "./graph";
import type { LayoutNote, LayoutRead } from "./placement";

/**
 * Test-only workflows for the canvas's landing and lines: built by the
 * product's own graph, from steps as a workflow's read serves them. A tile
 * is named by its step's id or its table's `src:` id.
 */

type Written = { id: string; operation: string; parameters: Record<string, unknown>; reads?: string[] };

/** The tables a step's inputs name; a SQL step says them itself. */
function readsOf(written: Written): string[] {
  if (written.reads) return written.reads;
  const inputs = OPERATIONS.find((o) => o.id === written.operation)?.inputs ?? [];
  return [...new Set(inputs.map((i) => written.parameters[i.name]).filter((v): v is string => typeof v === "string"))];
}

export const stepOf = (written: Written, ordinal: number, over: Partial<WorkflowStep> = {}): WorkflowStep => ({
  id: written.id,
  ordinal,
  operation: written.operation,
  parameters: written.parameters,
  proposedParameters: null,
  output: null,
  reads: readsOf(written),
  condition: "never_run",
  conditions: ["never_run"],
  causes: [],
  missingInputs: [],
  inputs: [],
  latestAttempt: null,
  lastSuccessAt: null,
  ...over,
});

export const graphOf = (written: Written[], layout: LayoutInput = { steps: {}, sources: {} }): CanvasGraph =>
  canvasGraph({ steps: written.map((w, i) => stepOf(w, i)), layout, tables: null, operations: OPERATIONS });

export const sql = (id: string, ...reads: string[]): Written => ({ id, operation: "sql_step", parameters: { sql: "SELECT 1", name: id }, reads });
export const buffer = (id: string, input: string): Written => ({ id, operation: "buffer", parameters: { input, name: id } });
export const spatialJoin = (id: string, left: string, right: string): Written => ({ id, operation: "spatial_join", parameters: { left, right, name: id } });
export const joinByKey = (id: string, left: string, right: string): Written => ({ id, operation: "join_by_key", parameters: { left, right, name: id } });

/** A written layout with these places; the tables by their names. */
export function layoutOf(at: Positions, notes: LayoutNote[] = []): LayoutRead {
  const layout: LayoutRead = { steps: {}, sources: {}, notes, updatedAt: "2026-01-01T00:00:00.000Z" };
  for (const [id, p] of Object.entries(at)) {
    if (id.startsWith("src:")) layout.sources[id.slice(4)] = p;
    else layout.steps[id] = p;
  }
  return layout;
}

export const note = (over: Partial<LayoutNote> = {}): LayoutNote => ({ id: "note", x: 0, y: 0, w: 240, h: 160, color: "yellow", text: "kept", ...over });

/** Three tables, a Spatial join of the first two and a Join by key of that
 * result with the third. */
export const RACKS: Written[] = [
  spatialJoin("joined", "berlin_districts", "bike_racks"),
  joinByKey("keyed", "joined", "district_population"),
];
export const DISTRICTS = "src:berlin_districts";
export const BIKES = "src:bike_racks";
export const POPULATION = "src:district_population";
/** Where Arrange puts them. */
export const RACKS_ARRANGED: Positions = {
  [DISTRICTS]: { x: 48, y: 40 },
  [BIKES]: { x: 48, y: 184 },
  [POPULATION]: { x: 48, y: 328 },
  joined: { x: 288, y: 184 },
  keyed: { x: 528, y: 184 },
};

/** The shipped template's workflow, read from its own file: its steps by
 * the names of what they write, and its layout with the section notes. */
export function rwanda(): { written: Written[]; layout: LayoutRead } {
  const file = JSON.parse(readFileSync("templates/rwanda-health-access/4/workflows/health-access-in-rwanda.json", "utf8")) as {
    steps: { id: string; operation: string; parameters: Record<string, unknown> }[];
    layout: LayoutRead;
  };
  // What the two SQL steps name in their queries.
  const reads: Record<string, string[]> = { nearest_facility: ["cell_centres", "health_facilities"], district_share: ["district_access"] };
  const nameOf = (id: string) => file.steps.find((s) => s.id === id)!.parameters.name as string;
  return {
    written: file.steps.map((s) => ({
      id: s.parameters.name as string,
      operation: s.operation,
      parameters: s.parameters,
      reads: reads[s.parameters.name as string],
    })),
    layout: { ...file.layout, steps: Object.fromEntries(Object.entries(file.layout.steps).map(([id, p]) => [nameOf(id), p])) },
  };
}

/** The same numbers on every run, from a seed. */
export function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A made-up workflow of `tables` tables and `steps` steps, each reading one
 * of the tables or of the few steps before it. */
export function madeUp(next: () => number, tables: number, steps: number): Written[] {
  const written: Written[] = [];
  for (let i = 0; i < steps; i++) {
    const read = () => (i === 0 || next() < 0.35 ? `t${Math.floor(next() * tables)}` : `s${i - 1 - Math.floor(next() * Math.min(i, 6))}`);
    const kind = next();
    if (kind < 0.2) written.push(sql(`s${i}`, ...new Set(Array.from({ length: 1 + Math.floor(next() * 3) }, read))));
    else if (kind < 0.6) written.push(buffer(`s${i}`, read()));
    else written.push(joinByKey(`s${i}`, read(), read()));
  }
  return written;
}

/** An arrangement as hands leave it: most tiles near where they were, one in
 * ten somewhere else, and none on another. */
export function movedByHand(next: () => number, arranged: Positions): Positions {
  const right = Math.max(...Object.values(arranged).map((p) => p.x)) + 240;
  const bottom = Math.max(...Object.values(arranged).map((p) => p.y)) + 144;
  const snap = (value: number) => Math.round(value / GRID) * GRID;
  const moved: Positions = {};
  const isFree = (at: Positions[string]) => Object.values(moved).every((p) => Math.abs(p.x - at.x) >= 152 || Math.abs(p.y - at.y) >= 122);
  for (const [id, p] of Object.entries(arranged)) {
    let at: Positions[string];
    let tries = 0;
    do {
      const far = 1 + tries / 40;
      at =
        next() < 0.1 || tries > 40
          ? { x: snap(next() * right * far), y: snap(next() * bottom * far) }
          : { x: p.x + snap((next() - 0.5) * 120), y: p.y + snap((next() - 0.5) * 120) };
      tries += 1;
    } while (!isFree(at));
    moved[id] = at;
  }
  return moved;
}

/** A large canvas arranged by hand, near the hard end for the lines' search:
 * 100 tiles and 125 lines, of which 91 bend. */
export function largeByHand(): { graph: CanvasGraph; at: Positions } {
  const next = numbers(18);
  const graph = graphOf(madeUp(next, 15, 85));
  return { graph, at: movedByHand(next, arrangeByDependency(graph.members, graph.edges)) };
}
