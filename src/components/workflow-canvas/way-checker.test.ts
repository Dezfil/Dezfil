import { describe, expect, it } from "vitest";
import type { WayTile } from "./line-ways";
import { cross, judge, levelDistance, nearestOf } from "./way-checker";

/** The judge of the drawn lines, on paths whose answer is plain to see. */

describe("whether two lines cross", () => {
  it.each([
    ["between two of its points", "M0 0 L10 0", "M5.5 -5 L5.5 5"],
    ["exactly on a point of each", "M0 0 L10 0", "M5 -5 L5 5"],
    ["at a slant, on a point", "M0 0 L10 10", "M0 10 L10 0"],
    ["after a stretch they share", "M0 0 L30 0", "M0 -10 L10 -10 L10 0 L20 0 L20 10 L30 10"],
    ["in a curve", "M0 0 C40 0 40 80 80 80", "M0 40 L80 40"],
  ])("yes: %s", (_, a, b) => {
    expect(cross(a, b)).toBe(true);
    expect(cross(b, a)).toBe(true);
  });

  it.each([
    ["side by side", "M0 0 L30 0", "M0 12 L30 12"],
    ["from one port, then apart", "M0 0 L30 0", "M0 0 L10 0 L10 -10 L30 -10"],
    ["into one entry, from two sides", "M0 -10 L10 -10 L10 0 L30 0", "M0 10 L20 10 L20 0 L30 0"],
    ["together for a stretch, then back to its side", "M0 0 L30 0", "M0 -10 L10 -10 L10 0 L20 0 L20 -10 L30 -10"],
  ])("no: %s", (_, a, b) => {
    expect(cross(a, b)).toBe(false);
    expect(cross(b, a)).toBe(false);
  });
});

describe("what a line comes near", () => {
  const tiles: WayTile[] = [
    { id: "from", kind: "source", x: 0, y: 0 },
    { id: "between", kind: "node", x: 240, y: 0 },
    { id: "to", kind: "node", x: 480, y: 0 },
  ];
  const line = { from: "from", to: "to" };

  it("names every part it passes through", () => {
    expect(judge("M114 36 L506 36", line, tiles).through).toEqual(["between tile"]);
    expect(judge("M114 36 L200 36 L200 0 L506 0", line, tiles).through).toEqual(["between tile", "between badge"]);
    expect(judge("M114 36 L160 36 L160 100 L500 100 L500 36 L506 36", line, tiles).through).toEqual(["between name", "to name"]);
  });

  it("measures how near it comes, its own tiles and their names included", () => {
    expect(judge("M114 36 L200 36 L200 -9.5 L460 -9.5 L460 36 L506 36", line, tiles)).toEqual({ through: [], nearest: 4, beside: "between badge" });
    expect(judge("M114 36 L118 36 L118 76 L200 76 L200 -40 L460 -40 L460 36 L506 36", line, tiles)).toEqual({ through: [], nearest: 3, beside: "from name" });
  });

  it("finds two level runs 5 apart", () => {
    const [a, b] = ["M0 0 L10 0 L10 -20 L90 -20", "M0 0 L5 0 L5 -25 L90 -25"];
    expect(levelDistance(a, b, { skipFirst: true })).toBe(5);
    // From one port they are one line first.
    expect(levelDistance(a, b)).toBe(0);
  });

  it("measures a curve against a line that meets it at its end", () => {
    const curve = "M0 0 C45 0 55 40 100 40";
    expect(nearestOf(curve, "M0 80 L20 80 L20 40 L100 40", 100)).toBe(0);
    expect(nearestOf(curve, "M0 80 L20 80 L20 52 L60 52 L60 40 L100 40", 50)).toBeGreaterThan(12);
  });
});
