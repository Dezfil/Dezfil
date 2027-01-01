import { describe, expect, it } from "vitest";
import { builderPhoneShape } from "./builder-phone";
import { AT_REST, coversTimeline, follow, sheetInsets, sheetStops, stageCovers, viewOnPhone } from "./sheet-stops";

/**
 * The builder on a phone in numbers: from which window on it takes the form,
 * the heights its card rests at, what the card covers of the map, and the
 * view a phone opens the map at.
 */

const at = (width: number, height: number, finger = true) => builderPhoneShape({ width, height }, finger);

describe("the builder's window", () => {
  it("is a phone's where the map would be narrower than the panel", () => {
    expect([at(390, 844), at(360, 640), at(759, 1000), at(760, 1000), at(1280, 800)]).toEqual(["foot", "foot", "foot", null, null]);
  });

  it("is a phone's on its side, though it is wider than that", () => {
    expect([at(844, 390), at(956, 440), at(1024, 700)]).toEqual(["side", "side", null]);
  });

  it("keeps its panel in a low window that a mouse works in", () => {
    // 1440 by 900 at a browser's zoom of 150 and of 200 per cent.
    expect([at(956, 440, false), at(844, 390, false), at(760, 320, false)]).toEqual([null, null, null]);
    // Too narrow for the panel beside the map is too narrow for either.
    expect([at(720, 380, false), at(390, 844, false)]).toEqual(["side", "foot"]);
  });
});

describe("the card", () => {
  it("rests at its tabs, in the middle, and under the top row", () => {
    expect(sheetStops("foot", 844)).toEqual([69, 388, 770]);
    expect(sheetStops("foot", 640)).toEqual([69, 294, 566]);
  });

  it("takes more than half of a low window, for the assistant's field and its Send", () => {
    expect(sheetStops("foot", 500)).toEqual([69, 250, 426]);
    expect(sheetStops("foot", 420)).toEqual([69, 250, 346]);
    // Never over the row at the top.
    expect(sheetStops("foot", 300)).toEqual([69, 226, 226]);
  });

  it("has two stops at the side", () => {
    expect(sheetStops("side", 390)).toEqual([69, 374]);
  });

  it("makes the map give way up to the middle stop, and no further", () => {
    const stops = sheetStops("foot", 844);
    expect([0, 1, 2].map((stop) => sheetInsets("foot", stops, stop).bottom)).toEqual([85, 404, 404]);
    expect(sheetInsets("foot", stops, 1)).toMatchObject({ top: 60, left: 0, right: 0 });
  });

  it("leaves the map beside it on a phone on its side, open or shut", () => {
    const stops = sheetStops("side", 390);
    expect(sheetInsets("side", stops, 0)).toEqual({ top: 60, left: 0, right: 348, bottom: 16 });
    expect(sheetInsets("side", stops, 1)).toEqual(sheetInsets("side", stops, 0));
  });
});

describe("what covers the map", () => {
  const edges = { left: 372, right: 416 };

  it("is the panel, the helpers and the header in a wide window, and the card on a phone", () => {
    expect(stageCovers(null, edges)).toEqual({ top: 62, right: 416, bottom: 14, left: 372 });
    const covered = sheetInsets("foot", sheetStops("foot", 844), 1);
    expect(stageCovers({ covered }, edges)).toBe(covered);
  });

  it("leaves the time strip in view beside the card, and under it at its lowest stop", () => {
    const over = [["foot", 0], ["foot", 1], ["foot", 2], ["side", 0], ["side", 1]] as const;
    expect(over.map(([shape, stop]) => coversTimeline({ shape, at: stop }))).toEqual([false, true, true, false, false]);
  });
});

describe("the card and what comes up in it", () => {
  const quiet = { helper: false, trouble: "", overMap: "" };

  it("rises for a helper and goes back to where it was", () => {
    const up = follow(AT_REST, { ...quiet, helper: true });
    expect(up.at).toBe(1);
    expect(follow(up, quiet).at).toBe(0);
    const fromTop = follow({ ...AT_REST, at: 2 }, { ...quiet, helper: true });
    expect([fromTop.at, follow(fromTop, quiet).at]).toEqual([2, 2]);
  });

  it("stays where a hand put it while nothing changes", () => {
    const up = { ...follow(AT_REST, { ...quiet, helper: true }), at: 2 };
    expect(follow(up, { ...quiet, helper: true })).toBe(up);
  });

  it("comes up for trouble, which its lowest stop would hide", () => {
    expect(follow(AT_REST, { ...quiet, trouble: "The style was not saved." }).at).toBe(1);
    // Under a helper the trouble waits for the helper to go.
    const helper = follow(AT_REST, { ...quiet, helper: true });
    const both = follow(helper, { ...quiet, helper: true, trouble: "The style was not saved." });
    expect(follow(both, { ...quiet, trouble: "The style was not saved." }).at).toBe(1);
  });

  it("goes down for what the map says over itself, once for each", () => {
    const up = { ...AT_REST, at: 2 };
    const down = follow(up, { ...quiet, overMap: "stale" });
    expect(down.at).toBe(0);
    // Brought up again by hand, it stays up while the same card stands.
    expect(follow({ ...down, at: 1 }, { ...quiet, overMap: "stale" }).at).toBe(1);
    expect(follow({ ...down, at: 1 }, { ...quiet, overMap: "stale\nmap 2" }).at).toBe(0);
    expect(follow({ ...down, at: 1 }, quiet).at).toBe(1);
  });

  it("comes up for each new trouble, and stays down when one of them ends", () => {
    const [first, second] = ["The style was not saved.", "The map was not published."];
    const down = { ...follow(AT_REST, { ...quiet, trouble: first }), at: 0 };
    expect(follow(down, { ...quiet, trouble: `${first}\n${second}` }).at).toBe(1);
    const both = { ...down, trouble: `${first}\n${second}` };
    expect(follow(both, { ...quiet, trouble: second }).at).toBe(0);
    expect(follow(both, quiet).at).toBe(0);
  });
});

describe("the view a phone opens at", () => {
  const saved = { lng: 48.4, lat: 32.4, zoom: 11, pitch: 30, bearing: 20 };
  const covered = sheetInsets("foot", sheetStops("foot", 844), 0);

  it("holds the ground the wide window holds, about the same middle", () => {
    const view = viewOnPhone(saved, { width: 390, height: 844 }, covered);
    expect(view.lng).toBeCloseTo(48.4, 9);
    expect(view.lat).toBeCloseTo(32.4, 9);
    // 390 of 1280 pixels: the same width of ground is about 1.7 zooms further out.
    expect(view.zoom).toBeCloseTo(11 + Math.log2(390 / 1280), 9);
    expect(view).toMatchObject({ pitch: 30, bearing: 20 });
  });

  it("is the saved one where nothing of the map is open", () => {
    expect(viewOnPhone(saved, { width: 300, height: 100 }, covered)).toBe(saved);
  });
});
