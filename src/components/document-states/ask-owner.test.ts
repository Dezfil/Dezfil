import { expect, it } from "vitest";
import { askOwner } from "./ask-owner";

const lena = { name: "Lena Fischer", sqlName: "lena_fischer" };
it("names the owner to ask, and nobody where asking them would lead nowhere", () => {
  expect(askOwner({ noun: "map", owner: lena, reader: "jonas_weber" })).toBe("Ask Lena, who owns this map.");
  expect(askOwner({ noun: "map", owner: lena, reader: "lena_fischer" })).toBeNull();
  expect(askOwner({ noun: "map", owner: lena, reader: "jonas_weber", ownerDeactivated: true })).toBeNull();
  expect(askOwner({ noun: "map", owner: null, reader: "jonas_weber" })).toBeNull();
  expect(askOwner({ noun: "map", owner: lena, reader: null })).toBeNull();
});
