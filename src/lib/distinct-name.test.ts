import { expect, it } from "vitest";
import { distinctName } from "./distinct-name";

/** The name something new takes beside others of its kind. */
it.each([
  ["a free name as it is", "Roads", ["Stops"], "Roads"],
  ["the second of a name with a 2", "Roads", ["Roads"], "Roads 2"],
  ["the next free number", "Roads", ["Roads", "Roads 2", "Roads 4"], "Roads 3"],
  ["the same words in other letters as taken", "Roads", ["ROADS"], "Roads 2"],
  ["a name that ends in a number, with its own set apart", "Census 2020", ["Census 2020"], "Census 2020 (2)"],
  ["the third of such a name", "Census 2020", ["Census 2020", "census 2020 (2)"], "Census 2020 (3)"],
])("gives %s", (_, name, taken, expected) => expect(distinctName(name, taken)).toBe(expected));
