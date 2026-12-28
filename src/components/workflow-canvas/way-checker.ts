import { SQUARE, tileParts, type Box } from "./tile-geometry";
import type { WayTile } from "./line-ways";

/**
 * Test-only judge of drawn lines. It reads nothing but the path a line draws
 * and the tiles' measures, samples the path closely and measures: it knows
 * nothing of how a way was found, so a fault there cannot hide in here.
 */

type Point = { x: number; y: number };
type Segment = { kind: "level" | "upright" | "curve"; points: Point[] };

/** The path's pieces, each as points at most about one unit apart. */
export function segmentsOf(path: string): Segment[] {
  const segments: Segment[] = [];
  let at: Point = { x: 0, y: 0 };
  for (const [, letter, rest] of path.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const v = rest.trim().split(/[\s,]+/).map(Number);
    if (v.some((value) => !Number.isFinite(value))) throw new Error(`not a drawable path: ${path}`);
    const from = at;
    if (letter === "M") at = { x: v[0], y: v[1] };
    else if (letter === "L") {
      at = { x: v[0], y: v[1] };
      const long = Math.hypot(at.x - from.x, at.y - from.y);
      const count = Math.max(1, Math.ceil(long));
      const kind = at.y === from.y ? "level" : at.x === from.x ? "upright" : "curve";
      segments.push({ kind, points: Array.from({ length: count + 1 }, (_, i) => ({ x: from.x + ((at.x - from.x) * i) / count, y: from.y + ((at.y - from.y) * i) / count })) });
    } else if (letter === "C") {
      at = { x: v[4], y: v[5] };
      const count = Math.max(8, Math.ceil(1.5 * (Math.abs(at.x - from.x) + Math.abs(at.y - from.y))));
      const points = Array.from({ length: count + 1 }, (_, i) => {
        const t = i / count;
        const u = 1 - t;
        const along = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
        return { x: along(from.x, v[0], v[2], v[4]), y: along(from.y, v[1], v[3], v[5]) };
      });
      segments.push({ kind: "curve", points });
    } else throw new Error(`an unknown command in ${path}`);
  }
  return segments;
}

const away = (p: Point, box: Box) => Math.hypot(Math.max(box.left - p.x, 0, p.x - box.right), Math.max(box.top - p.y, 0, p.y - box.bottom));
const PARTS = ["tile", "name", "badge"];

/**
 * What a drawn line passes through, and how near it comes to anything else.
 * Its own two tiles count like any other, except for the few units beside
 * their squares where the line leaves and enters level.
 */
export function judge(path: string, line: { from: string; to: string }, tiles: WayTile[]): { through: string[]; nearest: number; beside: string } {
  const points = segmentsOf(path).flatMap((s) => s.points);
  const start = points[0];
  const end = points[points.length - 1];
  const through = new Set<string>();
  let nearest = Infinity;
  let beside = "";
  for (const tile of tiles) {
    tileParts(tile.kind, tile).forEach((part, i) => {
      for (const p of points) {
        const leaving = tile.id === line.from && Math.abs(p.y - start.y) < 1 && p.x >= start.x && p.x < tile.x + SQUARE.x + SQUARE.w + 8;
        const entering = tile.id === line.to && Math.abs(p.y - end.y) < 1 && p.x <= end.x && p.x > tile.x + SQUARE.x - 8;
        if (i !== 1 && (leaving || entering)) continue;
        const distance = away(p, part);
        if (distance === 0) through.add(`${tile.id} ${PARTS[i]}`);
        if (distance < nearest) {
          nearest = distance;
          beside = `${tile.id} ${PARTS[i]}`;
        }
      }
    });
  }
  return { through: [...through], nearest, beside };
}

/** The level runs a line draws, from its start to its end. */
export const levelRuns = (path: string): { y: number; from: number; to: number }[] =>
  segmentsOf(path).flatMap(({ kind, points }) => {
    if (kind !== "level") return [];
    const [a, b] = [points[0], points[points.length - 1]];
    return [{ y: a.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) }];
  });

/** How near two lines run beside each other, level, over at least `over`
 * units; runs up to `until` only, for lines that may meet after it. */
export function levelDistance(a: string, b: string, { over = 1, until = Infinity, skipFirst = false } = {}): number {
  const runs = (path: string) => (skipFirst ? levelRuns(path).slice(1) : levelRuns(path)).map((r) => ({ ...r, to: Math.min(r.to, until) }));
  let nearest = Infinity;
  for (const p of runs(a)) for (const q of runs(b)) if (Math.min(p.to, q.to) - Math.max(p.from, q.from) > over) nearest = Math.min(nearest, Math.abs(p.y - q.y));
  return nearest;
}

/** How near two lines come to each other left of `until`, curves included. */
export function nearestOf(a: string, b: string, until: number): number {
  const [p, q] = [a, b].map((path) => segmentsOf(path).flatMap((s) => s.points.filter((point) => point.x <= until)));
  return Math.min(...p.map((one) => Math.min(...q.map((other) => Math.hypot(one.x - other.x, one.y - other.y)))));
}

/**
 * Whether two lines cross on the way. Lines that touch, start or end in one
 * point or share a stretch do not, unless they leave it on the other side.
 * So one is moved by a hair, once to either side: what crosses both times
 * crosses, and what only touches does so at most once.
 */
export function cross(a: string, b: string): boolean {
  const lineOf = (path: string) => segmentsOf(path).flatMap((s) => s.points);
  const side = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const [p, still] = [lineOf(a), lineOf(b)];
  return [1, -1].every((by) => {
    const q = still.map(({ x, y }) => ({ x: x + by * 0.0137, y: y + by * 0.0071 }));
    for (let i = 1; i < p.length; i++)
      for (let k = 1; k < q.length; k++) {
        if (Math.abs(p[i].x - q[k].x) > 4 || Math.abs(p[i].y - q[k].y) > 4) continue;
        if (side(p[i - 1], p[i], q[k - 1]) * side(p[i - 1], p[i], q[k]) < 0 && side(q[k - 1], q[k], p[i - 1]) * side(q[k - 1], q[k], p[i]) < 0) return true;
      }
    return false;
  });
}
