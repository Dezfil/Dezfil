import type { Positions } from "./arrange";
import type { CanvasEdge, CanvasMember } from "./graph";
import { lineEnd, lineStart, tileParts, TILE_W, type Box } from "./tile-geometry";
import { shareGaps } from "./way-lanes";
import { findWays, reachOf, type Errand, type Obstacle, type Point } from "./way-search";
import { CLEAR, drawWay } from "./way-turns";

/**
 * Which lines bend around the tiles, and how. A line whose curve is clear of
 * every square, badge and name keeps it. One whose curve is not leaves its
 * port level, goes over or under and enters the next port level, at least 8
 * clear of everything. Where there is no good way it keeps the curve and
 * passes behind.
 *
 * Pure, and a matter of places and links alone: not of the zoom, a
 * selection, a run's state or the order the tiles and links are listed in.
 */

export type WayTile = { id: string; kind: CanvasMember["kind"]; x: number; y: number };
export type WayLine = { id: string; from: string; to: string; entry: { index: number; count: number } | "sql" };
/** A bent line, from end to end, and the middle of its longest level run. */
export type Way = { start: Point; end: Point; path: string; word: Point };

/** The canvas's members and links as the ways see them: where each tile
 * stands, and which port of how many a link ends at. */
export function standingOn(members: CanvasMember[], edges: CanvasEdge[], at: Positions): { tiles: WayTile[]; lines: WayLine[] } {
  const byId = new Map(members.map((m) => [m.id, m]));
  return {
    tiles: members.flatMap(({ id, kind }) => (at[id] ? [{ id, kind, x: at[id].x, y: at[id].y }] : [])),
    lines: edges.flatMap((e): WayLine[] => {
      const reader = byId.get(e.to);
      if (reader?.kind !== "node") return [];
      if (e.attachment.kind === "sql") return reader.sql ? [{ id: e.id, from: e.from, to: e.to, entry: "sql" }] : [];
      const { port } = e.attachment;
      const index = reader.ports.findIndex((p) => p.name === port);
      return index < 0 ? [] : [{ id: e.id, from: e.from, to: e.to, entry: { index, count: reader.ports.length } }];
    }),
  };
}

/** How far the curve's two inner points stand from its ends: 45% of the run
 * and never less than 40, so a short line still leaves and lands level. */
export const curveReach = (startX: number, endX: number) => Math.max(40, Math.abs(endX - startX) * 0.45);

/** Points along the curve between two ports, close enough to test it. */
function alongCurve(start: Point, end: Point): Point[] {
  const reach = curveReach(start.x, end.x);
  const count = 64;
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    const u = 1 - t;
    return {
      x: u * u * u * start.x + 3 * u * u * t * (start.x + reach) + 3 * u * t * t * (end.x - reach) + t * t * t * end.x,
      y: u * u * (u + 3 * t) * start.y + t * t * (t + 3 * u) * end.y,
    };
  });
}

/** Whether a straight piece passes through a box, not merely along it. */
function passes(a: Point, b: Point, box: Box): boolean {
  let enters = 0;
  let leaves = 1;
  const sides = [
    [a.x - b.x, a.x - box.left],
    [b.x - a.x, box.right - a.x],
    [a.y - b.y, a.y - box.top],
    [b.y - a.y, box.bottom - a.y],
  ];
  for (const [by, room] of sides) {
    if (by === 0) {
      if (room <= 0) return false;
    } else if (by < 0) enters = Math.max(enters, room / by);
    else leaves = Math.min(leaves, room / by);
  }
  return enters < leaves;
}

const grown = (id: string, box: Box): Obstacle => ({ id, left: box.left - CLEAR, top: box.top - CLEAR, right: box.right + CLEAR, bottom: box.bottom + CLEAR });

/** Where lines end and start on a tile, from its left. */
const ENTRY = lineEnd({ x: 0, y: 0 }, { index: 0, count: 1 }).x;
const EXIT = lineStart({ x: 0, y: 0 }).x;

/** A tile: its parts, the whole of it with the clearance on, and the same
 * part by part. */
type Stood = { tile: WayTile; parts: Box[]; box: Obstacle; close: Obstacle[] };

function stand(tile: WayTile): Stood {
  const parts = tileParts(tile.kind, tile);
  const top = Math.min(...parts.map((p) => p.top));
  const bottom = Math.max(...parts.map((p) => p.bottom));
  const [square, ...others] = parts;
  // Beside the square, a line needs its level run out of the port, and into
  // a step's; a table has none there.
  const withPorts = { ...square, left: tile.kind === "node" ? tile.x + ENTRY : square.left, right: tile.x + EXIT };
  return {
    tile,
    parts,
    box: grown(tile.id, { left: tile.x, top, right: tile.x + TILE_W, bottom }),
    close: [withPorts, ...others].map((part) => grown(tile.id, part)),
  };
}

type Line = { id: string; from: Stood; to: Stood; start: Point; end: Point };

/** Whether the line's curve passes through anything. Its own two tiles count
 * too: it can run down through its table's name, and one that runs back to
 * the left crosses the tiles themselves. */
function isBlocked({ start, end }: Line, tiles: Stood[]): boolean {
  const points = alongCurve(start, end);
  const left = Math.min(...points.map((p) => p.x));
  const right = Math.max(...points.map((p) => p.x));
  const top = Math.min(start.y, end.y);
  const bottom = Math.max(start.y, end.y);
  return tiles.some(({ box, parts }) => {
    if (box.right <= left || box.left >= right || box.bottom <= top || box.top >= bottom) return false;
    return parts.some((part) => points.some((p, i) => i > 0 && passes(points[i - 1], p, part)));
  });
}

/** The lines that bend, by id; any other keeps its curve. `steps` is the
 * work of the search and of the lanes, the same on every machine. */
export function lineWays(tiles: WayTile[], lines: WayLine[]): { ways: Map<string, Way>; steps: number } {
  const standing = new Map(tiles.map((t) => [t.id, stand(t)]));
  const all = [...standing.values()];
  const drawn = lines.flatMap(({ id, from: fromId, to: toId, entry }): Line[] => {
    const from = standing.get(fromId);
    const to = standing.get(toId);
    return from && to ? [{ id, from, to, start: lineStart(from.tile), end: lineEnd(to.tile, entry) }] : [];
  });
  const blocked = drawn
    .filter((line) => isBlocked(line, all))
    // Sharing a gap asks who comes first: where a line stands says so, never
    // where it is listed.
    .sort((a, b) => a.start.x - b.start.x || a.start.y - b.start.y || a.end.x - b.end.x || a.end.y - b.end.y || (a.id < b.id ? -1 : 1));
  if (blocked.length === 0) return { ways: new Map(), steps: 0 };

  const errand = ({ from, to, start, end }: Line, out: Box, into: Box): Errand => ({ from: from.tile.id, to: to.tile.id, start, end, out: out.right, in: into.left });
  const boxes = all.map((s) => s.box);
  const first = findWays(boxes, blocked.map((line) => errand(line, line.from.box, line.to.box)));
  const bent = blocked.flatMap((line, i) => {
    const corners = first.ways[i];
    return typeof corners === "string" ? [] : [{ line, corners, boxes: boxes as Box[] }];
  });
  if (first.ways.includes("too large")) return { ways: new Map(), steps: 0 };
  let { steps } = first;

  // A tile counts as wide as its name, so a port can look covered, or a gap
  // shut, while there is room beside the squares. Those lines look again, at
  // the parts of the tiles they can get to.
  const again = blocked.filter((_, i) => typeof first.ways[i] === "string");
  if (again.length > 0) {
    const parts = all.flatMap((s) => s.close);
    for (const line of again) {
      const reach = reachOf(line.start, line.end);
      const near = parts.filter((p) => p.right > reach.left && p.left < reach.right && p.bottom > reach.top && p.top < reach.bottom);
      const { ways, steps: more } = findWays(near, [errand(line, line.from.close[0], line.to.close[0])]);
      steps += more;
      const [corners] = ways;
      if (typeof corners !== "string") bent.push({ line, corners, boxes: parts });
    }
    bent.sort((a, b) => blocked.indexOf(a.line) - blocked.indexOf(b.line));
  }

  const bends = new Set(bent.map(({ line }) => line));
  steps += shareGaps(bent, drawn.filter((line) => !bends.has(line)));
  return { ways: new Map(bent.map((way) => [way.line.id, { start: way.line.start, end: way.line.end, ...drawWay(way) }])), steps };
}
