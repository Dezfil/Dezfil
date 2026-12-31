import { describe, expect, it } from "vitest";
import { ALL_VIEWER_CONTROLS, type ViewerControls } from "@/lib/metadata/maps";
import { alsoPicked, CONTROL_ROWS, draftChoices, NOTHING_PICKED, notSent, OPENS_WITH_TOOLTIPS, type Picked } from "./reader-options";

const without = (...off: (keyof ViewerControls)[]): ViewerControls => ({ ...ALL_VIEWER_CONTROLS, ...Object.fromEntries(off.map((key) => [key, false])) });

describe("what a draft would be published with", () => {
  it("lists each control that a publication has, once, and beside them how the tooltips start", () => {
    expect([OPENS_WITH_TOOLTIPS, ...CONTROL_ROWS.map(({ key }) => key)].sort()).toEqual(Object.keys(ALL_VIEWER_CONTROLS).sort());
  });

  it("asks nothing about light and dark but how the map opens", () => {
    expect(CONTROL_ROWS.map(({ label }) => label)).toEqual(["3D tilt", "Fit to data", "Tooltip button", "Basemap picker", "Cursor coordinates"]);
  });

  it("has what is saved where nothing was picked since", () => {
    const saved = { theme: "dark" as const, viewerControls: without("fit") };
    expect(draftChoices(NOTHING_PICKED, saved, "light")).toEqual(saved);
    expect(draftChoices({ theme: "light" }, saved, "dark")).toEqual({ theme: "light", viewerControls: without("fit") });
    expect(draftChoices({ viewerControls: without("tilt") }, { ...saved, theme: null }, "light")).toEqual({ theme: "light", viewerControls: without("tilt") });
  });

  it("takes one control from a pick, and leaves the others as they are saved", () => {
    expect(draftChoices({ viewerControls: { tilt: false } }, { theme: "dark", viewerControls: without("coords") }, "light")).toEqual({ theme: "dark", viewerControls: without("tilt", "coords") });
    const both = alsoPicked({ theme: "dark", viewerControls: { tilt: false } }, { viewerControls: { fit: false } });
    expect(both).toEqual({ theme: "dark", viewerControls: { tilt: false, fit: false } });
    // What was not in what was sent, or was picked otherwise since, is still to go.
    expect(notSent(both, { theme: "dark", viewerControls: { tilt: true } })).toEqual({ viewerControls: { tilt: false, fit: false } });
    expect(notSent(both, both)).toEqual(NOTHING_PICKED);
  });

  it.each<[string, Picked, "light" | "dark", object]>([
    ["nothing picked, by day", NOTHING_PICKED, "light", { theme: "light", viewerControls: ALL_VIEWER_CONTROLS }],
    ["nothing picked, by night", NOTHING_PICKED, "dark", { theme: "dark", viewerControls: ALL_VIEWER_CONTROLS }],
    ["a mode other than the app's", { theme: "dark" }, "light", { theme: "dark", viewerControls: ALL_VIEWER_CONTROLS }],
    ["the app's own mode, which the app left since", { theme: "light" }, "dark", { theme: "light", viewerControls: ALL_VIEWER_CONTROLS }],
    ["controls alone, the mode still the app's", { viewerControls: without("tilt", "coords") }, "dark", { theme: "dark", viewerControls: without("tilt", "coords") }],
    ["both", { theme: "light", viewerControls: without("basemap") }, "dark", { theme: "light", viewerControls: without("basemap") }],
  ])("has with %s", (_, picked, composing, choices) => {
    expect(draftChoices(picked, null, composing)).toEqual(choices);
  });
});
