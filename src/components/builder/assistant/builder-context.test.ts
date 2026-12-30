import { describe, expect, it } from "vitest";
import { builderContext, builderFacts } from "./builder-context";

/** The builder's context carries its resolved theme, so an automatic check renders the appearance the person sees. */
describe("the builder supplies the appearance", () => {
  it("light and dark reach the context; the selected layer and map are unchanged", () => {
    expect(builderContext("m1", null, "dark")).toEqual({ page: "builder", mapId: "m1", selectedLayerId: null, appearance: "dark" });
    expect(builderContext("m1", "l1", "light")).toEqual({ page: "builder", mapId: "m1", selectedLayerId: "l1", appearance: "light" });
  });
});

describe("what the builder says of its map", () => {
  const map = { name: "Trams", layers: [{ id: "l1", name: "Stops" }, { id: "l2", name: "Lines" }] };
  it("names it, the selected layer and every layer there is", () => {
    expect(builderFacts(map, "l2")).toEqual({ page: "builder", mapName: "Trams", selectedLayerName: "Lines", layerIds: ["l1", "l2"] });
    expect(builderFacts(map, "gone")).toMatchObject({ selectedLayerName: null });
  });
  it("says nothing before the map is there", () => { expect(builderFacts(null, "l1")).toBeUndefined(); });
});
