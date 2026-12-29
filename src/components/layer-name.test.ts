import { describe, expect, it } from "vitest";
import { layerNameFor } from "./layer-name";

describe("the name a layer takes from its table", () => {
  it.each([
    ["collision_hotspots", "Collision hotspots"],
    ["wf_district_rates", "Wf district rates"],
    ["t2024_roads", "T2024 roads"],
    ["a-b", "A b"],
    ["roads_2", "Roads 2"],
    ["roads", "Roads"],
    // Only the first letter: the rest is as the table has it.
    ["NYC_taxi_Zones", "NYC taxi Zones"],
    ["_north__south_", "North south"],
  ])("%s becomes %s", (table, name) => expect(layerNameFor(table)).toBe(name));

  it("leaves a name with nothing to read in it", () => {
    expect(layerNameFor("__")).toBe("__");
  });

  it("says the same when it is asked again", () => {
    expect(layerNameFor(layerNameFor("collision_hotspots"))).toBe("Collision hotspots");
  });
});
