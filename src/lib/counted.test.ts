import { expect, it } from "vitest";
import { counted } from "./counted";

it("counts one thing as one", () => {
  expect([0, 1, 2, 12_345].map((n) => counted(n, "row"))).toEqual(["0 rows", "1 row", "2 rows", "12,345 rows"]);
  expect([counted(1, "is", "are"), counted(3, "is", "are")]).toEqual(["1 is", "3 are"]);
});
