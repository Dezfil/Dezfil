import { describe, expect, it } from "vitest";
import { formatCell, fullValue, geometryLabel } from "./result-format";

describe("result cell formatting", () => {
  it("labels geometry objects briefly and keeps WKT strings as geometry", () => {
    expect(geometryLabel({ type: "Point", coordinates: [13.405123456, 52.52] })).toBe("POINT (13.40512 52.52)");
    expect(geometryLabel({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] })).toBe("POLYGON (4 points)");
    expect(geometryLabel({ type: "MultiLineString", coordinates: [[[0, 0], [1, 1]], [[2, 2]]] })).toBe("MULTILINESTRING (3 points)");
    expect(formatCell("POINT (1 2)")).toEqual({ text: "POINT (1 2)", kind: "geometry" });
    expect(formatCell({ type: "Point", coordinates: [1, 2] }).kind).toBe("geometry");
  });
  it("formats null, numbers, booleans and plain text", () => {
    expect(formatCell(null)).toEqual({ text: "NULL", kind: "null" });
    expect(formatCell(12345)).toEqual({ text: "12345", kind: "number" });
    expect(formatCell(4.25)).toEqual({ text: "4.25", kind: "number" });
    expect(formatCell(true)).toEqual({ text: "true", kind: "text" });
    expect(formatCell("Mitte")).toEqual({ text: "Mitte", kind: "text" });
  });
  it("reads a time difference in words, also within a list or a row", () => {
    const waited = { months: 0, days: 1, micros: "7200000000" };
    expect(formatCell(waited)).toEqual({ text: "1 day 2 hours", kind: "text" });
    expect(fullValue(waited)).toBe("1 day 2 hours");
    expect(formatCell([waited, null])).toEqual({ text: '["1 day 2 hours",null]', kind: "text" });
    expect(formatCell({ waited, n: 1 })).toEqual({ text: '{"waited":"1 day 2 hours","n":1}', kind: "text" });
    expect(JSON.parse(fullValue({ waited }))).toEqual({ waited: "1 day 2 hours" });
    // The column's type decides, in the grid and in the value one copies.
    const looks = { months: 1, days: 2, micros: "3" }, type = "STRUCT(months INTEGER, days INTEGER, micros VARCHAR)";
    expect(formatCell(looks, type)).toEqual({ text: JSON.stringify(looks), kind: "text" });
    expect(JSON.parse(fullValue(looks, type))).toEqual(looks);
    expect(formatCell(waited, "INTERVAL").text).toBe("1 day 2 hours");
    expect(fullValue(waited, "INTERVAL")).toBe("1 day 2 hours");
  });
  it("gives the peek the whole value", () => {
    expect(fullValue({ type: "Point", coordinates: [1, 2] })).toContain('"type": "Point"');
    expect(fullValue("x")).toBe("x");
  });
});
