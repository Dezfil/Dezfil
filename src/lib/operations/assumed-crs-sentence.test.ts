import { describe, expect, it } from "vitest";
import { MEASURING, assumedCrsWarnings, runMeasures } from "./assumed-crs";
import { OPERATIONS } from "./catalog";

describe("which runs measure", () => {
  it("is decided for every tool of the catalog, and for nothing else", () => {
    expect(Object.keys(MEASURING).sort()).toEqual(OPERATIONS.map((o) => o.id).sort());
  });

  it.each([
    ["filter_by_location", { relation: "within_distance" }, true],
    ["filter_by_location", { relation: "intersects" }, false],
    // The relation a run without one gets.
    ["filter_by_location", {}, false],
    ["measure_columns", { measures: ["area"] }, true],
    ["measure_columns", { measures: ["x", "length"] }, true],
    // Coordinates as they are stored: nothing is measured.
    ["measure_columns", { measures: ["x", "y"] }, false],
    ["measure_columns", {}, false],
    ["buffer", {}, true],
    ["isochrone", {}, false],
    ["not_a_tool", {}, false],
  ])("%s with %j: %s", (operation, parameters, measures) => {
    expect(runMeasures(operation, parameters)).toBe(measures);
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
  ])("%s over %j", (operation, assumed, said) => {
    expect(assumedCrsWarnings(operation, {}, assumed)).toEqual(said);
  });
});
