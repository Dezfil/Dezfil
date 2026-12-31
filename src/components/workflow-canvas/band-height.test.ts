import { describe, expect, it } from "vitest";
import { cssRules } from "../testing/css-rules";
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

  it("leaves every button of the canvas in reach, in as many columns as that takes", () => {
    const stage = cssRules("src/components/workflow-canvas/WorkflowCanvas.module.css").filter(({ selector }) => selector === ".stage").map(({ body }) => body).join("");
    // Rows of one button's height, as many as end above the band, then the next column.
    expect(stage).toMatch(/grid-auto-flow: column/);
    expect(stage).toMatch(/grid-template-rows: repeat\(auto-fit, 38px\)/);
    const [, gap, rowsLeft, between] = /max-height: max\(calc\(100% - var\(--canvas-overlay-top\) - var\(--band-h, 0px\) - (\d+)px\), (\d) \* 38px \+ (\d+)px\)/.exec(stage)!.map(Number);
    const rowGap = Number(/gap: (\d+)px/.exec(stage)![1]);
    const rows = (room: number) => Math.floor((Math.max(room - gap, rowsLeft * 38 + between) + rowGap) / (38 + rowGap));
    // Under the top bar in full view, and in the framed canvas, from its own edge.
    for (const room of [240 + TOP_BAR - 62, 240 - 16]) expect(Math.ceil(8 / rows(room)), `${room} px`).toBe(2);
    expect(rows(0)).toBeGreaterThanOrEqual(2);
    // What the canvas says of its state begins past the last column.
    expect(cssRules("src/components/workflow-canvas/CanvasSaveStatus.module.css").find(({ selector }) => selector === ".canvasCorner")!.body)
      .toContain("var(--canvas-overlay-left) + var(--canvas-buttons, 38px) + 8px");
  });

  it("opens at the height it was given where that fits", () => {
    expect(clampHeight(250, canvasRoom("full", 720))).toBe(250);
  });
});
