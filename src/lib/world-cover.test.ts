import { describe, expect, it } from "vitest";
import { coverCanvas, floorFor } from "./world-cover";

/** The camera a canvas makes of the one it is asked for. The world is 512
 * pixels at zoom 0, so 1024 at zoom 1. */
describe("a camera held to a canvas the world covers", () => {
  it("goes no lower than where the world is as tall as the canvas, and stands on the equator there", () => {
    expect(floorFor(844)).toBeCloseTo(0.7211, 4);
    expect(floorFor(64)).toBe(-2);
    const held = coverCanvas({ lat: 31, zoom: -0.58 }, 844);
    expect(held.zoom).toBeCloseTo(0.7211, 4);
    expect(held.lat).toBeCloseTo(0, 9);
  });

  it("leaves a camera alone that shows no edge of the world", () => {
    const held = coverCanvas({ lat: 47.5, zoom: 6 }, 844);
    expect(held.zoom).toBe(6);
    expect(held.lat).toBeCloseTo(47.5, 9);
  });

  it("keeps half its height between its middle and the pole", () => {
    // At zoom 1 a canvas 512 high reaches the edge with its middle a quarter
    // of the world down, which is 66.51 degrees.
    expect(coverCanvas({ lat: 80, zoom: 1 }, 512).lat).toBeCloseTo(66.51326, 4);
    expect(coverCanvas({ lat: -80, zoom: 1 }, 512).lat).toBeCloseTo(-66.51326, 4);
  });
});
