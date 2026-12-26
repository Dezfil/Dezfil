import { describe, expect, it } from "vitest";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { defaultViz, type LayerFilter } from "@/lib/viz";
import { sendsFilteredRows } from "./filtered-rows";

const map = (filters: LayerFilter[], over: Partial<Layer> = {}, timeline: MapWithLayers["timeline"] = null) =>
  ({ timeline, layers: [{ id: "l", visible: true, viz: defaultViz("points"), filters, ...over }] }) as unknown as MapWithLayers;
const fares: LayerFilter = { field: "fare", kind: "range", min: 10, max: null };
const june: LayerFilter = { field: "seen", kind: "timerange", min: "2024-06-01", max: null };

describe("whether a published page receives rows its map does not draw", () => {
  it("does under a range on a number or a time", () => {
    expect(sendsFilteredRows(map([fares]))).toBe(true);
    expect(sendsFilteredRows(map([june]))).toBe(true);
  });

  it("does not where nothing is hidden, or the query leaves the rows out", () => {
    expect(sendsFilteredRows(map([]))).toBe(false);
    expect(sendsFilteredRows(map([{ ...fares, min: null }]))).toBe(false);
    expect(sendsFilteredRows(map([{ field: "kind", kind: "values", values: ["bus"] }]))).toBe(false);
    expect(sendsFilteredRows(map([fares], { viz: defaultViz("hexbin") }))).toBe(false);
    expect(sendsFilteredRows(map([fares], { visible: false }))).toBe(false);
  });

  it("leaves out the window of the timeline the page offers, and only that", () => {
    const docked = { layerId: "l", field: "seen" } as MapWithLayers["timeline"];
    expect(sendsFilteredRows(map([june], {}, docked))).toBe(false);
    expect(sendsFilteredRows(map([june, fares], {}, docked))).toBe(true);
    expect(sendsFilteredRows(map([june], {}, { ...docked!, layerId: "other" }))).toBe(true);
  });
});
