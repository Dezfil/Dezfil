import { describe, expect, it } from "vitest";
import { TOOL_WORK, assumedCrsWarnings, shapeWork } from "./assumed-crs";
import { OPERATIONS } from "./catalog";

describe("what a run does with shapes", () => {
  it("is decided for every tool of the catalog, and for nothing else", () => {
    expect(Object.keys(TOOL_WORK).sort()).toEqual(OPERATIONS.map((o) => o.id).sort());
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["filter_by_location", { relation: "within_distance" }, "measures"],
    ["filter_by_location", { relation: "intersects" }, "works on shapes"],
    // The relation a run without one gets.
    ["filter_by_location", {}, "works on shapes"],
    ["measure_columns", { measures: ["area"] }, "measures"],
    ["measure_columns", { measures: ["x", "length"] }, "measures"],
    // Coordinates as they are stored: nothing is measured.
    ["measure_columns", { measures: ["x", "y"] }, "works on shapes"],
    ["buffer", {}, "measures"],
    ["centroid", {}, "works on shapes"],
    ["isochrone", {}, "works on shapes"],
    ["join_by_key", {}, "neither"],
    ["sql_step", {}, "neither"],
    ["not_a_tool", {}, "neither"],
  ])("%s with %j: %s", (operation, parameters, work) => {
    expect(shapeWork(operation, parameters)).toBe(work);
  });
});

describe("the sentence", () => {
  const WGS = "came without a coordinate system, so WGS 84 was assumed.";
  it.each([
    ["buffer", ["stations"], [`Measurements may be off. “stations” ${WGS}`]],
    ["isochrone", ["stations"], [`Positions may be off. “stations” ${WGS}`]],
    ["nearest_join", ["a", "b"], [`Measurements may be off. “a” and “b” ${WGS}`]],
    ["nearest_join", ["a", "b", "c"], [`Measurements may be off. “a”, “b” and “c” ${WGS}`]],
    // One dataset in both places is one dataset.
    ["nearest_join", ["a", "a"], [`Measurements may be off. “a” ${WGS}`]],
    ["buffer", [], []],
    // It leaves the shapes as they came, so nothing of its own is off.
    ["join_by_key", ["a"], []],
  ])("%s over %j", (operation, assumed, said) => {
    expect(assumedCrsWarnings(operation, {}, assumed)).toEqual(said);
  });
});
