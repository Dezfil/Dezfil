import { describe, expect, it } from "vitest";
import { BAND_GAP, BAND_MIN, canvasRoom, clampHeight, tallestBand } from "./band-store";

/** How high the results band goes: what it leaves of the canvas has to hold a
 * node's panel with its fields. */

const TOP_BAR = 58, FOOT = 14;
/** Where the band's handle lies in a window, dragged as high as it goes. */
const handleAt = (windowHeight: number) => {
  const full = canvasRoom("full", windowHeight);
  return windowHeight - FOOT - clampHeight(windowHeight, full) - BAND_GAP;
};

describe("the results band dragged to the top", () => {
  it.each([1080, 900, 768, 720])("stops 240 px under the top bar of a window %d high", (height) => {
    expect(handleAt(height) - TOP_BAR).toBe(240);
  });

  it("keeps its least height in a window with no room for both", () => {
    expect(clampHeight(900, canvasRoom("full", 400))).toBe(BAND_MIN);
    expect(tallestBand(canvasRoom("full", 400))).toBe(BAND_MIN);
  });

  it("leaves the framed canvas as much, whose room starts under the bar", () => {
    const room = 824;
    expect(room - clampHeight(900, canvasRoom("framed", room)) - BAND_GAP).toBe(240);
  });

  it("opens at the height it was given where that fits", () => {
    expect(clampHeight(250, canvasRoom("full", 720))).toBe(250);
  });
});
