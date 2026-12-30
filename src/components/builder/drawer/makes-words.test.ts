import { describe, expect, it } from "vitest";
import { makesWords } from "./makes-words";

type Made = Parameters<typeof makesWords>[0];

/** The sentence, its bold pieces between stars. */
const said = (made: Made) => makesWords(made).map(({ text, strong }) => (strong ? `*${text}*` : text)).join("");

const shapes = (shapeCount: number, shapeType: string | null, rowCount = shapeCount): Made =>
  ({ rowCount, shapeCount, shapeType, counts: "counted", geometry: shapeType === null ? "undetermined" : "classified", geometryType: shapeType });
const table = (rowCount: number): Made => ({ rowCount, shapeCount: 0, shapeType: null, counts: "counted", geometry: "none", geometryType: null });
const declared = (rowCount: number, shapeType: string): Made => ({ ...shapes(rowCount, shapeType), counts: "declared" });

describe("what a run would make", () => {
  it.each<[string, Made]>([
    ["Makes *4,812 polygons*", shapes(4812, "POLYGON")],
    ["Makes *1 polygon*", shapes(1, "MULTIPOLYGON")],
    ["Makes *1 point*", shapes(1, "POINT")],
    ["Makes *2 points*", shapes(2, "MULTIPOINT")],
    ["Makes *1 line*", shapes(1, "LINESTRING")],
    ["Makes *20 lines*", shapes(20, "MULTILINESTRING")],
    // Of several kinds, or not known.
    ["Makes *4,812 shapes*", shapes(4812, "POINT+POLYGON")],
    ["Makes *1 shape*", shapes(1, "GEOMETRYCOLLECTION")],
    ["Makes *3 shapes*", shapes(3, null)],
    // Rows without a shape are not hidden.
    ["Makes *4,700 polygons* and *112 rows* without a shape", shapes(4700, "POLYGON", 4812)],
    ["Makes *1 point* and *1 row* without a shape", shapes(1, "POINT", 2)],
    // The kind of what is counted, not of an empty polygon beside it.
    ["Makes *1 point* and *1 row* without a shape", { ...shapes(1, "POINT", 2), geometryType: "POINT+POLYGON" }],
    ["Makes no shapes", shapes(0, null)],
    ["Makes no shapes, only *12 rows* without one", shapes(0, null, 12)],
    ["Makes no shapes, only *1 row* without one", { ...shapes(0, null, 1), geometry: "classified", geometryType: "POLYGON" }],
    ["Makes a table with *12 rows*", table(12)],
    ["Makes a table with *1 row*", table(1)],
    ["Makes an empty table", table(0)],
    // Nobody counted: the most there can be.
    ["Makes up to *4,812 points*", declared(4812, "POINT")],
    ["Makes up to *1 polygon*", declared(1, "POLYGON")],
    ["Makes no shapes", declared(0, "POINT")],
  ])("%s", (sentence, made) => {
    expect(said(made)).toBe(sentence);
  });
});
