import { describe, expect, it } from "vitest";
import { hintPlace, hintWidth } from "./hint-place";

/** The canvas between the buttons and the right edge, above the results. */
const FREE = { left: 484, top: 62, right: 1280, bottom: 500 };
const SIZE = { width: 240, height: 80 };
const tile = (left: number, top: number) => ({ left, top, right: left + 100, bottom: top + 80 });

describe("where a tile's hint stands", () => {
  it("under the tile and centred on it", () => {
    expect(hintPlace(tile(800, 200), SIZE, FREE, [])).toEqual({ left: 730, top: 286 });
  });

  it("over it where the results are too near below", () => {
    expect(hintPlace(tile(800, 400), SIZE, FREE, [])).toEqual({ left: 730, top: 314 });
  });

  it("over it where the next tile stands below, and beside it where both are taken", () => {
    const [below, above, right, left] = [tile(800, 300), tile(800, 100), tile(960, 200), tile(640, 200)];
    const place = (...others: ReturnType<typeof tile>[]) => hintPlace(tile(800, 200), SIZE, FREE, others);
    expect(place(below)).toEqual({ left: 730, top: 114 });
    expect(place(below, above)).toEqual({ left: 906, top: 200 });
    expect(place(below, above, right)).toEqual({ left: 554, top: 200 });
    // Taken on all four sides, as in a dense workflow.
    expect(place(below, above, right, left)).toEqual({ left: 730, top: 286 });
  });

  it("not beside it past the free canvas, even where under and over are taken", () => {
    const [below, above] = [tile(560, 300), tile(560, 100)];
    expect(hintPlace(tile(560, 200), SIZE, { ...FREE, right: 800 }, [below, above])).toEqual({ left: 490, top: 286 });
  });

  it("clear of the minimap in the corner", () => {
    const minimap = { left: 1084, top: 372, right: 1264, bottom: 484 };
    expect(hintPlace(tile(1100, 280), SIZE, FREE, [minimap])).toEqual({ left: 1030, top: 194 });
  });

  it("beside the buttons and the right edge, never past them", () => {
    expect(hintPlace(tile(490, 200), SIZE, FREE, []).left).toBe(484);
    expect(hintPlace(tile(1170, 200), SIZE, FREE, []).left).toBe(1040);
  });

  it("as wide as about forty letters, or as the canvas where it would be too tall for it", () => {
    const words = (width: number) => Math.ceil(24_000 / width);
    expect(hintWidth(FREE, words)).toBe(264);
    expect(hintWidth({ ...FREE, right: 684 }, words)).toBe(200);
    expect(hintWidth({ ...FREE, bottom: 122 }, words)).toBe(796);
  });

  it("whole in the free canvas where there is room neither under nor over the tile", () => {
    const low = { ...FREE, bottom: 240 };
    const place = hintPlace(tile(800, 100), SIZE, low, []);
    expect(place.top).toBeGreaterThanOrEqual(low.top);
    expect(place.top + SIZE.height).toBeLessThanOrEqual(low.bottom);
  });
});
