import { expect, it } from "vitest";
import { acceptedColumns } from "./columns";

const offered = (format: "pair" | "wkt") => acceptedColumns(format, [
  { name: "lon", type: "DOUBLE" }, { name: "number", type: "UINTEGER" }, { name: "text", type: "VARCHAR" }, { name: "lasts", type: "INTERVAL" },
], null).map(({ name }) => name);

it("offers numbers and texts for a pair, and no length of time, whose name begins like a whole number's", () => {
  expect(offered("pair")).toEqual(["lon", "number", "text"]);
  expect(offered("wkt")).toEqual(["text"]);
});
