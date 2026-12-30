import { describe, expect, it } from "vitest";
import { ALL_VIEWER_CONTROLS, type ViewerControls } from "@/lib/metadata/maps";
import { CONTROL_ROWS, draftChoices, NOTHING_PICKED, type Picked } from "./reader-options";

const EVERY = { tilt: true, fit: true, basemap: true, coords: true } as ViewerControls;
const without = (...off: (keyof ViewerControls)[]): ViewerControls => ({ ...EVERY, ...Object.fromEntries(off.map((key) => [key, false])) });

describe("what a draft would be published with", () => {
  it("lists each control that a published page still has, once", () => {
    expect(CONTROL_ROWS.map(({ key }) => key).sort()).toEqual(Object.keys(ALL_VIEWER_CONTROLS).filter((key) => key !== "theme").sort());
  });

  it("asks nothing about light and dark but how the map opens", () => {
    expect(CONTROL_ROWS.map(({ label }) => label)).toEqual(["3D tilt", "Fit to data", "Basemap picker", "Cursor coordinates"]);
  });

  it.each<[string, Picked, "light" | "dark", object]>([
    ["nothing picked, by day", NOTHING_PICKED, "light", { theme: "light", viewerControls: EVERY }],
    ["nothing picked, by night", NOTHING_PICKED, "dark", { theme: "dark", viewerControls: EVERY }],
    ["a mode other than the app's", { theme: "dark" }, "light", { theme: "dark", viewerControls: EVERY }],
    ["the app's own mode, which the app left since", { theme: "light" }, "dark", { theme: "light", viewerControls: EVERY }],
    ["controls alone, the mode still the app's", { viewerControls: without("tilt", "coords") }, "dark", { theme: "dark", viewerControls: without("tilt", "coords") }],
    ["both", { theme: "light", viewerControls: without("basemap") }, "dark", { theme: "light", viewerControls: without("basemap") }],
  ])("has with %s", (_, picked, composing, choices) => {
    expect(draftChoices(picked, composing)).toEqual(choices);
  });
});
