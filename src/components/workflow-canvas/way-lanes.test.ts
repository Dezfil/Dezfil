import { describe, expect, it } from "vitest";
import type { Box } from "./tile-geometry";
import { shareGaps, type Routed } from "./way-lanes";
import type { Point } from "./way-search";

/** Lanes alone: ways given by their corners, in a gap between plain boxes. */

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
/** Corners from x and y by turns: level to an x, upright to a y, and so on. */
function corners(start: Point, ...steps: number[]): Point[] {
  const points = [start];
  steps.forEach((step, i) => {
    const last = points[points.length - 1];
    points.push(i % 2 === 0 ? { x: step, y: last.y } : { x: last.x, y: step });
  });
  return points;
}
/** A way that comes from a height of its own, runs level at `y` from `from` to
 * `to`, and leaves for another. */
const run = (startY: number, from: number, y: number, to: number, endY: number, boxes: Box[]): Routed => ({
  corners: corners({ x: from - 200, y: startY }, from, y, to, endY, to + 200),
  boxes,
});
const heightOf = (way: Routed) => way.corners[2].y;

describe("level runs in one gap", () => {
  /** Boxes above and under a gap between two heights. */
  const gap = (top: number, bottom: number) => [box(0, top - 100, 400, top), box(0, bottom, 400, bottom + 100)];

  it("run 12 apart, the shorter one along the wall", () => {
    const boxes = gap(-100, 0);
    const long = run(300, -50, 0, 450, 310, boxes);
    const short = run(300, 50, 0, 350, 320, boxes);
    shareGaps([long, short]);
    expect([heightOf(short), heightOf(long)]).toEqual([0, -12]);
  });

  it("start from the wall, not from where the shorter one stood", () => {
    // Its way took the height of some other tile's edge, 6 off the wall: from
    // there the longer one had 7.5 left, of 13.5 in all.
    const boxes = gap(0, 13.5);
    const long = run(300, -50, 7.5, 450, 310, boxes);
    const short = run(300, 50, 7.5, 350, 320, boxes);
    shareGaps([long, short]);
    expect(Math.abs(heightOf(short) - heightOf(long))).toBe(12);
  });

  it("close up where 12 is not free, and share where 4 is not", () => {
    const heights = (room: number, count: number) => {
      const boxes = gap(0, room);
      const ways = Array.from({ length: count }, (_, i) => run(300, -50 - i, 0, 450 + i, 310 + 20 * i, boxes));
      shareGaps(ways);
      return ways.map(heightOf).sort((a, b) => a - b);
    };
    expect(heights(7.5, 2)).toEqual([0, 7.5]);
    expect(heights(9, 3)).toEqual([0, 4.5, 9]);
    expect(heights(3, 3)).toEqual([0, 0, 0]);
    expect(heights(9, 4)).toEqual([0, 4.5, 9, 9]);
  });

  it("each stay in their own free room when they have no gap in common", () => {
    // The second shares a gap with the first, and another with the third; the
    // first and the third share none. As one group, a lane was in a box.
    const first = run(300, 0, 0, 300, 310, [box(0, 0, 300, 100)]);
    const second = run(300, 100, 0, 700, 320, [box(100, -60, 700, -20), box(100, 30, 700, 100)]);
    const third = run(300, 500, 10, 800, 330, [box(500, -60, 800, 10), box(500, 40, 800, 100)]);
    shareGaps([first, second, third]);
    expect(heightOf(first)).toBeLessThanOrEqual(0);
    expect(heightOf(second)).toBeGreaterThanOrEqual(-20);
    expect(heightOf(second)).toBeLessThanOrEqual(30);
    expect(heightOf(third)).toBeGreaterThanOrEqual(10);
    expect(heightOf(third)).toBeLessThanOrEqual(40);
    // The two that do share one are apart.
    expect(Math.abs(heightOf(first) - heightOf(second))).toBe(12);
  });

  it("keep away from a run at a port's height, which stays", () => {
    const boxes = gap(-100, 0);
    const port: Routed = { corners: corners({ x: -100, y: 0 }, 500, 50, 700), boxes: [] };
    const way = run(300, 50, 0, 350, 320, boxes);
    shareGaps([port, way]);
    expect(port.corners[0].y).toBe(0);
    expect(heightOf(way)).toBe(-12);
  });

  it("move apart over boxes that end at different heights, those beyond moving along", () => {
    // Over one box, over a taller one too, and over a third, taller still.
    const boxes = [box(0, 0, 200, 100), box(250, -5, 350, 100), box(400, -14, 500, 100)];
    const three = (above: Box[]) => {
      const all = [...boxes, ...above];
      const ways = [run(50, -50, 0, 225, 50, all), run(60, -60, -5, 375, 60, all), run(70, -70, -14, 525, 70, all)];
      shareGaps(ways);
      return ways.map(heightOf);
    };
    expect(three([])).toEqual([0, -12, -24]);
    // With a box right above them the outer one can go 3 and no more: it does,
    // and the second has no room to leave the first.
    expect(three([box(-200, -200, 700, -18)])).toEqual([0, -5, -17]);
    // Nor has it when the one beyond runs at a port's height.
    const two = [run(50, -50, 0, 225, 50, boxes.slice(0, 2)), run(60, -60, -5, 375, 60, boxes.slice(0, 2))];
    const port: Routed = { corners: corners({ x: -80, y: -20 }, 600, 90, 800), boxes: boxes.slice(0, 2) };
    shareGaps([...two, port]);
    expect([...two.map(heightOf), port.corners[1].y]).toEqual([0, -5, -20]);
  });

  it("stay where they are when nothing is beside them", () => {
    const way = run(300, 50, -40, 350, 320, gap(-100, 0));
    const far = run(300, 50, -80, 350, 330, gap(-100, 0));
    shareGaps([way, far]);
    expect([heightOf(way), heightOf(far)]).toEqual([-40, -80]);
  });
});

describe("upright pieces in one gap", () => {
  const between = (left: number, right: number) => [box(left - 100, -500, left, 500), box(right, -500, right + 100, 500)];
  const down = (startY: number, x: number, endY: number, boxes: Box[]): Routed => ({ corners: corners({ x: -200, y: startY }, x, endY, 400), boxes });

  it("stand in the middle of an 80 wide gap, as one soft turn each", () => {
    const boxes = between(100, 180);
    const ways = [down(-50, 100, 200, boxes), down(0, 100, 300, boxes)];
    shareGaps(ways);
    expect(ways.map((w) => w.corners[1].x)).toEqual([140, 140]);
  });

  it("share a narrower gap around its middle, so that their lines do not cross", () => {
    const boxes = between(100, 140);
    // Both go down; the lower one turns first.
    const upper = down(-50, 100, 200, boxes);
    const lower = down(0, 100, 300, boxes);
    shareGaps([upper, lower]);
    expect([lower.corners[1].x, upper.corners[1].x]).toEqual([114, 126]);
  });
});

describe("lines into a step's one entry", () => {
  it("come together only in the last gap before it", () => {
    // Two ways reach the entry's height long before the step at 700, past the
    // boxes over and under it that end at 390.
    const boxes = [box(240, -150, 390, -20), box(240, 90, 390, 220), box(700, -30, 860, 110)];
    const upper: Routed = { corners: corners({ x: 0, y: -140 }, 150, 36, 730), boxes };
    const lower: Routed = { corners: corners({ x: 0, y: 200 }, 150, 36, 730), boxes };
    shareGaps([upper, lower]);
    const early = (way: Routed) => way.corners[2];
    expect([early(upper).y, early(lower).y]).toEqual([30, 42]);
    expect(early(upper).x).toBeLessThan(200);
    // After the last box both turn to the entry.
    for (const way of [upper, lower]) {
      const at = way.corners[way.corners.length - 2];
      expect(at.x).toBeGreaterThan(390);
      expect(at.y).toBe(36);
    }
  });
});
