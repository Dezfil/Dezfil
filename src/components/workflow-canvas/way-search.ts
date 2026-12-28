import type { Box } from "./tile-geometry";

/**
 * The search for a line's way around the tiles, in level and upright pieces
 * from port to port. All lines of a canvas share one sparse grid: the edges
 * of the boxes to go around, and the heights of the ports. The shortest way
 * wins, a turn counted as some length, and the upper one of two equal ways.
 *
 * Pure. What comes out are the way's corners; sharing a gap between lines
 * and rounding the corners come after.
 */

export type Point = { x: number; y: number };
/** What a way goes around: a tile, or a part of one, with the clearance on it. */
export type Obstacle = Box & { id: string };
/** One line to find a way for, from a port of one tile to another's. It runs
 * level from `start` to the x `out` and from the x `in` to `end`; its own
 * tiles do not stop it there, any other does. */
export type Errand = { from: string; to: string; start: Point; end: Point; out: number; in: number };
/** Why a line has no way: a tile covers a port, none is short enough, or the
 * canvas is so large that none is looked for. */
export type NoWay = "covered" | "none" | "too large";

/** What a turn costs, in length: a way with fewer turns wins over one that is
 * a little shorter. */
const TURN = 24;
/** What it costs when only the length counts: enough to choose between two
 * equally short ways, never enough to choose a longer one. */
const TURN_IN_A_TIE = 0.01;
/** A way is too long when it is longer than the straight run between the ports
 * by more than this and by more than this share. A line behind a tile reads
 * better than one that runs around half the canvas. */
const TOO_LONG = 400;
const TOO_LONG_SHARE = 0.5;
/** No more crossings than this: about three hundred tiles moved by hand,
 * whose ways take up to a second, or far more in columns and rows. A larger
 * grid is not built. */
const MOST_CROSSINGS = 300_000;
/** Lower level runs cost this much more per unit and unit of height: too
 * little to choose a longer way, enough to go over when both are equal. */
const LOWER = 1e-10;
const SAME = 0.01;

/** The length a way from port to port must not pass. */
function longestWay(start: Point, end: Point): number {
  const straight = Math.hypot(end.x - start.x, end.y - start.y);
  return straight + Math.max(TOO_LONG, straight * TOO_LONG_SHARE);
}

/** The space a way from port to port can get to without being too long. */
export function reachOf(start: Point, end: Point): Box {
  const spare = (longestWay(start, end) - Math.abs(end.x - start.x) - Math.abs(end.y - start.y)) / 2;
  return {
    left: Math.min(start.x, end.x) - spare,
    top: Math.min(start.y, end.y) - spare,
    right: Math.max(start.x, end.x) + spare,
    bottom: Math.max(start.y, end.y) + spare,
  };
}

/** The values in order, near repeats left out. */
function ruled(values: number[]): Float64Array {
  const sorted = [...values].sort((a, b) => a - b);
  const kept: number[] = [];
  for (const v of sorted) if (kept.length === 0 || v - kept[kept.length - 1] > SAME) kept.push(v);
  return Float64Array.from(kept);
}

function indexIn(values: Float64Array, value: number): number {
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (values[mid] < value - SAME) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** The states still to visit, the most promising first. */
class Queue {
  private costs: number[] = [];
  private states: number[] = [];
  get size() {
    return this.states.length;
  }
  clear() {
    this.costs.length = 0;
    this.states.length = 0;
  }
  push(cost: number, state: number) {
    let at = this.states.length;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (this.costs[parent] <= cost) break;
      this.costs[at] = this.costs[parent];
      this.states[at] = this.states[parent];
      at = parent;
    }
    this.costs[at] = cost;
    this.states[at] = state;
  }
  pop(): number {
    const first = this.states[0];
    const cost = this.costs.pop()!;
    const state = this.states.pop()!;
    const size = this.states.length;
    if (size > 0) {
      let at = 0;
      for (;;) {
        let child = 2 * at + 1;
        if (child >= size) break;
        if (child + 1 < size && this.costs[child + 1] < this.costs[child]) child += 1;
        if (cost <= this.costs[child]) break;
        this.costs[at] = this.costs[child];
        this.states[at] = this.states[child];
        at = child;
      }
      this.costs[at] = cost;
      this.states[at] = state;
    }
    return first;
  }
}

/** The corners alone: points on the way that change no direction go. */
export function cornersOf(points: Point[]): Point[] {
  const corners: Point[] = [];
  for (const p of points) {
    const last = corners[corners.length - 1];
    if (last && Math.abs(last.x - p.x) < SAME && Math.abs(last.y - p.y) < SAME) continue;
    const before = corners[corners.length - 2];
    const straightOn =
      before &&
      ((Math.abs(before.x - last.x) < SAME && Math.abs(last.x - p.x) < SAME) ||
        (Math.abs(before.y - last.y) < SAME && Math.abs(last.y - p.y) < SAME));
    if (straightOn) corners.pop();
    corners.push({ ...p });
  }
  return corners;
}

/** Whether level and upright pieces take turns from port to port. Between
 * places so large that a few units more are the same number, a piece can
 * have no length left, and then the corners around it are gone. */
function isWhole(corners: Point[]): boolean {
  return (
    corners.length >= 4 &&
    corners.length % 2 === 0 &&
    corners.every((p, i) => {
      if (i === 0) return true;
      const before = corners[i - 1];
      const [across, down] = [Math.abs(p.x - before.x), Math.abs(p.y - before.y)];
      return i % 2 === 1 ? down < SAME && across >= SAME : across < SAME && down >= SAME;
    })
  );
}

/**
 * The corners of a way for each errand, its ports included, or why there is
 * no good one. `steps` counts the states visited, a measure of the work that
 * is the same on every machine.
 */
export function findWays(obstacles: Obstacle[], errands: Errand[]): { ways: (Point[] | NoWay)[]; steps: number } {
  const isOpen = (left: number, right: number, y: number, own: string) =>
    !obstacles.some((o) => o.id !== own && o.right > left + SAME && o.left < right - SAME && o.bottom > y + SAME && o.top < y - SAME);
  const open = new Set(errands.filter((e) => isOpen(e.start.x, e.out, e.start.y, e.from) && isOpen(e.in, e.end.x, e.end.y, e.to)));

  const xs = ruled([...obstacles.flatMap((o) => [o.left, o.right]), ...[...open].flatMap((e) => [e.out, e.in])]);
  const ys = ruled([...obstacles.flatMap((o) => [o.top, o.bottom]), ...[...open].flatMap((e) => [e.start.y, e.end.y])]);
  const across = xs.length;
  const down = ys.length;
  if (open.size === 0 || across * down > MOST_CROSSINGS) return { ways: errands.map((e) => (open.has(e) ? "too large" : "covered")), steps: 0 };
  // The heights where a level run can go along a box. Every other height is a
  // port's, of use to its own line alone, and is stepped over.
  const isEdge = new Uint8Array(down);
  // Whether the piece from a crossing to the next, on the right or under it,
  // runs through a box.
  const levelShut = new Uint8Array(across * down);
  const uprightShut = new Uint8Array(across * down);
  for (const o of obstacles) {
    const left = indexIn(xs, o.left);
    const right = indexIn(xs, o.right);
    const top = indexIn(ys, o.top);
    const bottom = indexIn(ys, o.bottom);
    isEdge[top] = isEdge[bottom] = 1;
    for (let j = top + 1; j < bottom; j++) for (let i = left; i < right; i++) levelShut[j * across + i] = 1;
    for (let i = left + 1; i < right; i++) for (let j = top; j < bottom; j++) uprightShut[j * across + i] = 1;
  }

  // A state is a crossing and the direction it was reached in: even level,
  // odd upright. The arrays serve every errand; `round` says whose a value is.
  const count = across * down * 2;
  const cost = new Float64Array(count);
  const length = new Float64Array(count);
  const cameFrom = new Int32Array(count);
  const reached = new Int32Array(count);
  const done = new Int32Array(count);
  const queue = new Queue();
  let round = 0;
  let steps = 0;

  const search = ({ start, end, out: outX, in: inX }: Errand, turn: number): Point[] | null => {
    round += 1;
    queue.clear();
    const startJ = indexIn(ys, start.y);
    const endI = indexIn(xs, inX);
    const endJ = indexIn(ys, end.y);
    const longest = longestWay(start, end) - (outX - start.x) - (end.x - inX);

    const reach = (state: number, i: number, j: number, atCost: number, atLength: number, previous: number) => {
      if (reached[state] === round && cost[state] <= atCost + 1e-9) return;
      const left = Math.abs(xs[i] - inX) + Math.abs(ys[j] - end.y);
      if (atLength + left > longest + SAME) return;
      // The turns the way still needs count too: one from an upright piece,
      // two from a level one at the wrong height.
      const turns = state & 1 ? 1 : j === endJ ? 0 : 2;
      reached[state] = round;
      cost[state] = atCost;
      length[state] = atLength;
      cameFrom[state] = previous;
      queue.push(atCost + left + turns * turn, state);
    };
    const level = (state: number, i: number, j: number, next: number) => {
      const run = Math.abs(xs[next] - xs[i]);
      const turned = state & 1 ? turn : 0;
      reach((j * across + next) * 2, next, j, cost[state] + run * (1 + LOWER * (ys[j] - ys[0])) + turned, length[state] + run, state);
    };
    const upright = (state: number, i: number, j: number, by: 1 | -1) => {
      let next = j;
      for (;;) {
        if (by > 0 ? next + 1 >= down || uprightShut[next * across + i] : next === 0 || uprightShut[(next - 1) * across + i]) return;
        next += by;
        if (isEdge[next] || next === endJ || next === startJ) break;
      }
      const run = Math.abs(ys[next] - ys[j]);
      const turned = state & 1 ? 0 : turn;
      reach((next * across + i) * 2 + 1, i, next, cost[state] + run + turned, length[state] + run, state);
    };

    reach((startJ * across + indexIn(xs, outX)) * 2, indexIn(xs, outX), startJ, 0, 0, -1);
    while (queue.size > 0) {
      const state = queue.pop();
      if (done[state] === round) continue;
      done[state] = round;
      steps += 1;
      const crossing = state >> 1;
      const i = crossing % across;
      const j = (crossing / across) | 0;
      if (i === endI && j === endJ && !(state & 1)) {
        const points: Point[] = [end];
        for (let s = state; s >= 0; s = cameFrom[s]) points.push({ x: xs[(s >> 1) % across], y: ys[((s >> 1) / across) | 0] });
        points.push(start);
        const corners = cornersOf(points.reverse());
        return isWhole(corners) ? corners : null;
      }
      if (!(state & 1) || isEdge[j] || j === startJ || j === endJ) {
        if (i + 1 < across && !levelShut[crossing]) level(state, i, j, i + 1);
        if (i > 0 && !levelShut[crossing - 1]) level(state, i, j, i - 1);
      }
      upright(state, i, j, 1);
      upright(state, i, j, -1);
      // The last turn, into the port's own run.
      if (state & 1 && i === endI && j === endJ) reach(crossing * 2, i, j, cost[state] + turn, length[state], state);
    }
    return null;
  };

  const find = (errand: Errand): Point[] | NoWay => {
    if (!open.has(errand)) return "covered";
    // A way with few turns can crowd out a shorter one with more, and then be
    // too long itself. So where the first search finds none, one more asks
    // for the length alone.
    return search(errand, TURN) ?? search(errand, TURN_IN_A_TIE) ?? "none";
  };

  return { ways: errands.map(find), steps };
}
