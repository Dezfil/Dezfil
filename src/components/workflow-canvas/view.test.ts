import { describe, expect, it } from "vitest";
import { BARE_ZOOM, FAR_ZOOM, MIN_ZOOM, TEXT_MIN, detailAt, fitOptions, leastText } from "./view";

/** The fit's padding (reference 13; adds the helper's
 * right): what the pane takes when it overlays, and what a shifted panel
 * moved by, keep the fit out from under both. */
describe("fitOptions", () => {
  it("keeps the reference's insets, and the first column's names clear of the buttons at the left in both views", () => {
    expect(fitOptions("framed").padding).toEqual({ top: "56px", right: "56px", bottom: "56px", left: "98px" });
    expect(fitOptions("full", false, 120).padding).toEqual({ top: "76px", right: "56px", bottom: "176px", left: "520px" });
  });
  it("keeps the full view's first column clear of a pane the always-open rail moved right", () => {
    expect(fitOptions("full", false, 0, 0, 156).padding).toMatchObject({ left: "676px" });
    // The framed view's canvas card moves with the pane: its insets are its own.
    expect(fitOptions("framed", false, 0, 0, 156).padding).toMatchObject({ left: "98px" });
  });
  it("an open panel takes the right edge; the helper's right adds to it", () => {
    expect(fitOptions("full", true).padding).toMatchObject({ right: "386px" });
    expect(fitOptions("full", false, 0, 354).padding).toMatchObject({ right: "410px" });
    expect(fitOptions("full", true, 0, 354).padding).toMatchObject({ right: "740px" });
    expect(fitOptions("framed", true, 0, 354).padding).toMatchObject({ right: "740px" });
  });
});

describe("the words' size on the screen", () => {
  it("never goes below the smallest size the app writes, down to the lowest zoom", () => {
    for (const zoom of [1, 0.68, FAR_ZOOM, BARE_ZOOM, MIN_ZOOM]) expect(leastText(zoom) * zoom).toBeCloseTo(TEXT_MIN);
  });

  it("writes everything, then the names alone, then nothing", () => {
    expect([1, 0.68, FAR_ZOOM].map(detailAt)).toEqual(["near", "near", "near"]);
    expect([0.59, 0.4, BARE_ZOOM].map(detailAt)).toEqual(["far", "far", "far"]);
    expect([0.29, MIN_ZOOM].map(detailAt)).toEqual(["bare", "bare"]);
  });
});
