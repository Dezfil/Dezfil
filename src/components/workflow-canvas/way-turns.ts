import type { Box } from "./tile-geometry";
import { SOFT, type Routed } from "./way-lanes";
import { cornersOf, type Point } from "./way-search";

/**
 * Drawing a way: its level runs joined by soft turns, as a path, and the spot
 * for the line's word. A turn as wide as the page allows is one curve in the
 * middle of its gap; in a narrower gap it is an upright piece with two round
 * corners, never rounder than the free room beside them, so that rounding a
 * corner brings the line no nearer to a tile.
 */

/** The clearance the ways were found with, which a corner may use up. */
export const CLEAR = 8;
/** The roundest corner. */
const ROUND = SOFT / 2;
/** A quarter circle as a cubic. */
const ARC = 0.5523;
const SAME = 0.02;

const n = (value: number) => String(Math.round(value * 100) / 100);

/** An upright piece as the drawing sees it. */
type Turn = {
  x: number;
  y1: number;
  y2: number;
  /** The way's direction before and after: 1 to the right, -1 to the left. */
  into: number;
  out: number;
  /** The free room to its left and right, as far as it matters. */
  left: number;
  right: number;
};

function turnsOf(corners: Point[], boxes: Box[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 2; i < corners.length - 1; i += 2) {
    const [a, b] = [corners[i - 1], corners[i]];
    const top = Math.min(a.y, b.y);
    const bottom = Math.max(a.y, b.y);
    let left = ROUND;
    let right = ROUND;
    for (const box of boxes) {
      if (box.bottom <= top + SAME || box.top >= bottom - SAME) continue;
      if (box.right <= b.x + SAME) left = Math.min(left, Math.max(0, b.x - box.right));
      if (box.left >= b.x - SAME) right = Math.min(right, Math.max(0, box.left - b.x));
    }
    turns.push({ x: b.x, y1: a.y, y2: b.y, into: Math.sign(a.x - corners[i - 2].x), out: Math.sign(corners[i + 1].x - b.x), left, right });
  }
  return turns;
}

/** The path of a way, and the middle of the longest level run that is left
 * between its turns. */
export function drawWay({ corners: moved, boxes }: Routed): { path: string; word: Point } {
  // A piece that moved into line with its neighbours is no turn any more.
  const corners = cornersOf(moved);
  const start = corners[0];
  const end = corners[corners.length - 1];
  const turns = turnsOf(corners, boxes);
  // How far a turn at `x` may reach into the level run beside it: to the
  // run's middle where another turn waits at its other end.
  const reach = (i: number, x: number, by: 1 | -1) => {
    const next = turns[i + by];
    return next ? Math.abs(next.x - x) / 2 : Math.abs((by > 0 ? end.x : start.x) - x);
  };
  let path = `M${n(start.x)} ${n(start.y)}`;
  let from = start;
  let word: Point = start;
  let longest = -1;
  /** Draws level on to `x`, and keeps the longest run's middle. */
  const levelTo = (x: number) => {
    const run = Math.abs(x - from.x);
    if (run > longest + 0.5) {
      longest = run;
      word = { x: (x + from.x) / 2, y: from.y };
    }
    path += ` L${n(x)} ${n(from.y)}`;
  };
  turns.forEach((turn, i) => {
    const { y1, y2, into, out } = turn;
    const high = Math.abs(y2 - y1);
    const down = Math.sign(y2 - y1);
    const beside = Math.min(reach(i, turn.x, -1), reach(i, turn.x, 1));
    if (into === out && Math.min(turn.left, turn.right, beside) >= ROUND - SAME) {
      levelTo(turn.x - into * ROUND);
      from = { x: turn.x + into * ROUND, y: y2 };
      path += ` C${n(turn.x)} ${n(y1)} ${n(turn.x)} ${n(y2)} ${n(from.x)} ${n(y2)}`;
      return;
    }
    let { x } = turn;
    let round: number;
    if (into === out) round = Math.min(ROUND, CLEAR + Math.min(turn.left, turn.right), high / 2, beside);
    else {
      // The line turns back. Its corners are round towards the tile it goes
      // around, so the piece first moves out into the free room.
      const free = into > 0 ? turn.right : turn.left;
      round = Math.min(ROUND, CLEAR + free, high / 2);
      x += into * Math.max(0, Math.min(free, round - CLEAR));
      round = Math.min(round, reach(i, x, -1), reach(i, x, 1));
    }
    const soft = round * (1 - ARC);
    levelTo(x - into * round);
    path += ` C${n(x - into * soft)} ${n(y1)} ${n(x)} ${n(y1 + down * soft)} ${n(x)} ${n(y1 + down * round)}`;
    path += ` L${n(x)} ${n(y2 - down * round)}`;
    path += ` C${n(x)} ${n(y2 - down * soft)} ${n(x + out * soft)} ${n(y2)} ${n(x + out * round)} ${n(y2)}`;
    from = { x: x + out * round, y: y2 };
  });
  levelTo(end.x);
  return { path, word };
}
