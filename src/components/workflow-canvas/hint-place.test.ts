import { describe, expect, it } from "vitest";
import { hintPlace } from "./hint-place";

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

  it("over it where the next tile stands below, and under it where both are taken", () => {
    const [below, above] = [tile(800, 300), tile(800, 100)];
    expect(hintPlace(tile(800, 200), SIZE, FREE, [below]).top).toBe(114);
    expect(hintPlace(tile(800, 200), SIZE, FREE, [below, above]).top).toBe(286);
  });

  it("beside the buttons and the right edge, never past them", () => {
    expect(hintPlace(tile(490, 200), SIZE, FREE, []).left).toBe(484);
    expect(hintPlace(tile(1170, 200), SIZE, FREE, []).left).toBe(1040);
  });

  it("whole in the free canvas where there is room neither under nor over the tile", () => {
    const low = { ...FREE, bottom: 240 };
    const place = hintPlace(tile(800, 100), SIZE, low, []);
    expect(place.top).toBeGreaterThanOrEqual(low.top);
    expect(place.top + SIZE.height).toBeLessThanOrEqual(low.bottom);
  });
});
