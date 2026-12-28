import { GRID, NODE_W, ORIGIN, snap, type Position, type Positions } from "./arrange";
import type { CanvasEdge, CanvasMember } from "./graph";

/**
 * Where a tile without a place lands: a step in the column after what it
 * reads, a table in the first column, each in the next free row. Opening a
 * workflow, a read that brings new tiles to an open page and a tool added
 * beside the selected tile all land by this. From the same places, and with
 * the same tiles arriving in the same order, the spots are the same; a tile
 * that stands is not moved, so an open page keeps a spot that a fresh one
 * would choose differently by then.
 *
 * Pure. Nothing that already stands is moved, and nothing is saved.
 */

/** Tiles closer than this across stand in one column; a tile and a gutter
 * of two grid steps. */
const COLUMN_REACH = NODE_W + 2 * GRID;
/** Arrange's own columns. */
const COLUMN_STEP = 240;
/** Two tiles in one column need this much between their tops. Arrange's rows
 * are 136 to 144 apart, so a place it left empty counts as free. */
const ROW_CLEAR = 136;
const ROW_STEP = 144;

/** The column after the one at `x`: the nearest that already stands 160 to
 * 240 to the right, else one of Arrange's steps on. */
function columnAfter(x: number, standing: Position[]): number {
  const near = standing.map((p) => p.x).filter((other) => other - x >= COLUMN_REACH && other - x <= COLUMN_STEP);
  return near.length > 0 ? Math.min(...near) : x + COLUMN_STEP;
}

/** The first free row at or under `y` in the column at `x`. Every try leaves
 * the tiles it met above it, so there are never more tries than tiles. A
 * place can be any number an API caller saved: far enough out, a row more
 * is the same number, and the search stops there. */
function freeRow(x: number, y: number, standing: Position[]): Position {
  let at = y;
  for (let tries = 0; tries < standing.length; tries++) {
    const inTheWay = standing.filter((p) => Math.abs(p.x - x) < COLUMN_REACH && Math.abs(p.y - at) < ROW_CLEAR);
    if (inTheWay.length === 0) break;
    const next = snap(Math.max(...inTheWay.map((p) => p.y)) + ROW_STEP);
    if (!(next > at)) break;
    at = next;
  }
  return { x, y: at };
}

const highest = (places: Position[]) => Math.min(...places.map((p) => p.y));

/** Where a step that reads tiles at `inputs` lands among `standing`. */
export function landAfter(inputs: Position[], standing: Position[]): Position {
  return freeRow(columnAfter(Math.max(...inputs.map((p) => p.x)), standing), highest(inputs), standing);
}

/**
 * Places for the tiles in `arriving`, one after another in the graph's own
 * order, tables first and steps after what they read, each seeing the ones
 * before it. `standing` is every place already taken.
 */
export function landTiles(arriving: CanvasMember[], edges: CanvasEdge[], standing: Positions): Positions {
  const taken: Positions = { ...standing };
  const landed: Positions = {};
  for (const member of arriving) {
    const places = Object.values(taken);
    const inputs = edges
      // What a step was built from is its past, not what it reads now.
      .filter((e) => e.to === member.id && e.time !== "lineage")
      .flatMap((e) => (taken[e.from] ? [taken[e.from]] : []));
    let at: Position;
    if (places.length === 0) at = { ...ORIGIN };
    else if (inputs.length > 0) at = landAfter(inputs, places);
    else {
      const first = Math.min(...places.map((p) => p.x));
      const inFirst = places.filter((p) => p.x - first < COLUMN_REACH);
      at =
        member.kind === "source"
          ? freeRow(first, highest(inFirst), places)
          : freeRow(columnAfter(first, places), highest(places), places);
    }
    taken[member.id] = at;
    landed[member.id] = at;
  }
  return landed;
}
