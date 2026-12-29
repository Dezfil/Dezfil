import type { Shape } from "./clicked-place";

/**
 * What a place looks like, taken apart into what a mark can follow: the edges
 * of its areas, its lines, its points. In a layer drawn from tiles a place
 * comes in parts, each in the square of its own tile, and every part goes a
 * little past that square, where the tiler cut it. Those cuts are no edges of
 * the place, so each part ends at its square and the parts meet there.
 */

/** Longitude, latitude and, where the data has one, a height. */
export type Ground = number[];

export interface Strokes {
  edges: Ground[][];
  lines: Ground[][];
  points: Ground[];
}

/** One tile's part of a place, in the tile's own square from 0 to 1. */
export interface TilePart {
  x: number;
  y: number;
  z: number;
  shape: Shape;
}

/** The lines and points of a geometry, whole. */
export function strokesOf(shape: Shape): Strokes {
  const at = shape.coordinates;
  switch (shape.type) {
    case "Polygon": return { edges: at as Ground[][], lines: [], points: [] };
    case "MultiPolygon": return { edges: (at as Ground[][][]).flat(), lines: [], points: [] };
    case "LineString": return { edges: [], lines: [at as Ground[]], points: [] };
    case "MultiLineString": return { edges: [], lines: at as Ground[][], points: [] };
    case "Point": return { edges: [], lines: [], points: [at as Ground] };
    case "MultiPoint": return { edges: [], lines: [], points: at as Ground[] };
    default: return joined((shape.geometries ?? []).map(strokesOf));
  }
}

const joined = (all: Strokes[]): Strokes => ({
  edges: all.flatMap((one) => one.edges),
  lines: all.flatMap((one) => one.lines),
  points: all.flatMap((one) => one.points),
});

/** The stretch of a straight line inside the tile's square, as shares of its
 * length; null where it passes by. */
function stretchInside(a: Ground, b: Ground): [from: number, to: number] | null {
  let from = 0;
  let to = 1;
  for (const axis of [0, 1]) {
    const run = b[axis] - a[axis];
    if (run === 0) {
      if (a[axis] < 0 || a[axis] > 1) return null;
      continue;
    }
    const [enters, leaves] = [-a[axis] / run, (1 - a[axis]) / run].sort((p, q) => p - q);
    from = Math.max(from, enters);
    to = Math.min(to, leaves);
  }
  return from < to ? [from, to] : null;
}

/** A line cut at the tile's square: the stretches inside it, in order. */
export function insideTile(line: Ground[]): Ground[][] {
  const kept: Ground[][] = [];
  let open: Ground[] | null = null;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const stretch = stretchInside(a, b);
    if (!stretch) { open = null; continue; }
    const at = (share: number): Ground =>
      share === 0 ? a : share === 1 ? b : [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
    if (!open || stretch[0] > 0) kept.push(open = [at(stretch[0])]);
    open.push(at(stretch[1]));
    if (stretch[1] < 1) open = null;
  }
  return kept;
}

/** The place's strokes on the ground, from its parts in the tiles that are
 * there. A point in two tiles' margins is one point: the tile it lies in has
 * it. */
export function strokesInTiles(parts: readonly TilePart[]): Strokes {
  return joined(parts.map(({ x, y, z, shape }) => {
    const across = 2 ** z;
    const ground = ([px, py]: Ground): Ground => [
      ((x + px) / across) * 360 - 180,
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py)) / across))) * 180) / Math.PI,
    ];
    const cut = (lines: Ground[][]) => lines.flatMap(insideTile).map((line) => line.map(ground));
    const { edges, lines, points } = strokesOf(shape);
    return {
      edges: cut(edges),
      lines: cut(lines),
      points: points.filter(([px, py]) => px >= 0 && px < 1 && py >= 0 && py < 1).map(ground),
    };
  }));
}
