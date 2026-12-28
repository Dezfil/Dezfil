import { describe, expect, it } from "vitest";
import { findWays, type Errand, type Obstacle, type Point } from "./way-search";

/** The search alone, on plain boxes: which way it takes, and when none. */

const box = (id: string, left: number, top: number, right: number, bottom: number): Obstacle => ({ id, left, top, right, bottom });
/** A line at height 0 from a box that ends at 0 to one that starts at `to`. */
const line = (to: number, endY = 0): Errand => ({ from: "from", to: "to", start: { x: -30, y: 0 }, end: { x: to + 30, y: endY }, out: 0, in: to });
const ends = (to: number, endY = 0) => [box("from", -160, -50, 0, 90), box("to", to, endY - 50, to + 160, endY + 90)];
const way = (obstacles: Obstacle[], errand: Errand): Point[] => {
  const found = findWays(obstacles, [errand]).ways[0];
  if (typeof found === "string") throw new Error(`no way: ${found}`);
  return found;
};
const heights = (points: Point[]) => [...new Set(points.map((p) => p.y))];

describe("a line's way around the boxes", () => {
  it("is the shorter one, over or under", () => {
    expect(heights(way([...ends(400), box("m", 100, -60, 300, 40)], line(400)))).toEqual([0, 40]);
    expect(heights(way([...ends(400), box("m", 100, -40, 300, 60)], line(400)))).toEqual([0, -40]);
  });

  it("goes over when both are equal", () => {
    expect(heights(way([...ends(400), box("m", 100, -50, 300, 50)], line(400)))).toEqual([0, -50]);
  });

  it("leaves and enters level, and turns at the boxes' edges", () => {
    expect(way([...ends(400), box("m", 100, -40, 300, 60)], line(400))).toEqual([
      { x: -30, y: 0 },
      { x: expect.any(Number), y: 0 },
      { x: expect.any(Number), y: -40 },
      { x: expect.any(Number), y: -40 },
      { x: expect.any(Number), y: 0 },
      { x: 430, y: 0 },
    ]);
  });

  it("prefers a way with fewer turns to one that is a little shorter", () => {
    // Over the first and under the second is 20 shorter than over both.
    const both = [...ends(700), box("a", 100, -20, 300, 200), box("b", 400, -50, 600, 20)];
    expect(heights(way(both, line(700)))).toEqual([0, -50]);
    // Now 60 shorter, which is worth two turns.
    const higher = [...ends(700), box("a", 100, -20, 300, 200), box("b", 400, -70, 600, 20)];
    expect(heights(way(higher, line(700)))).toEqual([0, -20, 20]);
  });

  it("takes the shorter way with more turns when the one with fewer is too long", () => {
    // Under both columns is 413 longer than the straight run with four turns,
    // over the first and under the second 389 with six.
    const tile = (id: string, x: number, y: number) => box(id, x - 8, y - 8, x + 152, y + 122.5);
    const column = [tile("a1", 240, -8), tile("a2", 240, 120), tile("b1", 480, -200), tile("b2", 480, -72), tile("b3", 480, 56)];
    const errand: Errand = { from: "s", to: "e", start: { x: 114, y: 36 }, end: { x: 746, y: 36 }, out: 152, in: 712 };
    const found = way([tile("s", 0, 0), tile("e", 720, 0), ...column], errand);
    expect(heights(found)).toEqual([36, -16, 178.5]);
  });

  it("asks for the length alone where fewer turns had crowded out the shorter way", () => {
    // Before the gate, over both boxes has two turns fewer than over one and
    // under the other and is 40 longer, so it is preferred up to there. Behind
    // the gate the wall adds 310: 410 in all for the one, 370 for the other.
    const obstacles = [
      ...ends(600),
      box("a", 80, -20, 140, 1000),
      box("b", 200, -50, 260, 10),
      box("over the gate", 320, -1000, 330, 0),
      box("under the gate", 320, 0, 330, 1000),
      box("wall", 400, -1000, 480, 155),
    ];
    expect(heights(way(obstacles, line(600)))).toEqual([0, -20, 10, 155]);
  });

  it("is none when it is longer by more than 400 and by more than half", () => {
    // Around the wall is 600 longer than the straight run either way.
    const wall = (to: number) => box("wall", to / 2 - 80, -300, to / 2 + 80, 300);
    const found = (to: number) => findWays([...ends(to), wall(to)], [line(to)]).ways[0];
    expect(found(1200)).not.toBe("none");
    expect(found(1100)).toBe("none");
    // Longer by more than half, but not by 400.
    const low = box("wall", 100, -190, 300, 190);
    expect(findWays([...ends(400), low], [line(400)]).ways[0]).not.toBe("none");
  });

  it("tells a covered port from a way that is not there", () => {
    expect(findWays([...ends(400), box("on", -40, -10, 60, 20)], [line(400)]).ways).toEqual(["covered"]);
    expect(findWays([...ends(400), box("on", 380, -10, 440, 20)], [line(400)]).ways).toEqual(["covered"]);
  });

  it("does the same work and finds the same ways whatever the boxes' order", () => {
    const boxes = [...ends(700, 80), box("a", 100, -40, 300, 200), box("b", 400, -50, 600, 200)];
    expect(findWays([...boxes].reverse(), [line(700, 80)])).toEqual(findWays(boxes, [line(700, 80)]));
  });

  it("is not looked for on a grid beyond a fixed size, and a covered port asks for none at all", () => {
    // As many boxes as no canvas has, each at a place of its own.
    const many = Array.from({ length: 60_000 }, (_, i) => box(`m${i}`, 1000 + 11 * i, 1000 + 13 * i, 1004 + 11 * i, 1005 + 13 * i));
    const middle = box("m", 100, -40, 300, 60);
    expect(findWays([...ends(400), middle, ...many], [line(400)])).toEqual({ ways: ["too large"], steps: 0 });
    expect(findWays([...ends(400), box("on the port", -20, -40, 60, 60), ...many], [line(400)])).toEqual({ ways: ["covered"], steps: 0 });
  });
});
