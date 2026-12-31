import { expect, it } from "vitest";
import { acceptedColumns } from "./columns";

const offered = (format: "pair" | "wkt") => acceptedColumns(format, [
  { name: "lon", type: "DOUBLE" }, { name: "number", type: "UINTEGER" }, { name: "text", type: "VARCHAR" }, { name: "lasts", type: "INTERVAL" },
  { name: "both", type: "DOUBLE[]" },
], null).map(({ name }) => name);

it("offers numbers and texts for a pair, and neither a length of time nor a list, whose names begin like a number's", () => {
  expect(offered("pair")).toEqual(["lon", "number", "text"]);
  expect(offered("wkt")).toEqual(["text"]);
});
