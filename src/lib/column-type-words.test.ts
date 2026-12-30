import { DuckDBInstance, DuckDBTypeId } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { columnTypeWords } from "./column-type-words";

/**
 * Every kind the engine can answer has its word, or keeps the engine's on
 * purpose. The engine names the types here itself, so a new spelling of one
 * fails this rather than showing up in a table.
 */

/** A value of each kind of column, by the engine's own number for the kind. */
const KINDS: Partial<Record<keyof typeof DuckDBTypeId, [value: string, word: string][]>> = {
  BOOLEAN: [["true", "Yes or no"]],
  TINYINT: [["1::TINYINT", "Whole number"]], SMALLINT: [["1::SMALLINT", "Whole number"]], INTEGER: [["1", "Whole number"]],
  BIGINT: [["1::BIGINT", "Whole number"]], HUGEINT: [["1::HUGEINT", "Whole number"]], BIGNUM: [["1::BIGNUM", "Whole number"]],
  UTINYINT: [["1::UTINYINT", "Whole number"]], USMALLINT: [["1::USMALLINT", "Whole number"]], UINTEGER: [["1::UINTEGER", "Whole number"]],
  UBIGINT: [["1::UBIGINT", "Whole number"]], UHUGEINT: [["1::UHUGEINT", "Whole number"]],
  FLOAT: [["1::FLOAT", "Decimal"]], DOUBLE: [["1::DOUBLE", "Decimal"]], DECIMAL: [["1.5", "Decimal"], ["1.5::DECIMAL(38,10)", "Decimal"]],
  VARCHAR: [["'a'", "Text"], ["'{}'::JSON", "JSON"]], UUID: [["uuid()", "Text"]],
  ENUM: [["'a'::ENUM('a', 'b[]', 'STRUCT(c)')", "Text"]],
  DATE: [["DATE '2026-01-02'", "Date"]],
  TIME: [["TIME '01:02:03'", "Time"]], TIME_NS: [["'01:02:03'::TIME_NS", "Time"]], TIME_TZ: [["'01:02:03+01'::TIMETZ", "Time"]],
  TIMESTAMP: [["TIMESTAMP '2026-01-02'", "Date and time"]], TIMESTAMP_S: [["'2026-01-02'::TIMESTAMP_S", "Date and time"]],
  TIMESTAMP_MS: [["'2026-01-02'::TIMESTAMP_MS", "Date and time"]], TIMESTAMP_NS: [["'2026-01-02'::TIMESTAMP_NS", "Date and time"]],
  TIMESTAMP_TZ: [["'2026-01-02'::TIMESTAMPTZ", "Date and time"]], TIMESTAMP_TZ_NS: [["'2026-01-02'::TIMESTAMPTZ_NS", "Date and time"]],
  LIST: [["[1, 2]", "List"], ["[[1.5]]", "List"], ["[{'a': 1}]", "List"], ["['a'::ENUM('a')]", "List"], ["[MAP {'a': 1}]", "List"]],
  ARRAY: [["[1, 2]::INTEGER[2]", "List"], ["[[1, 2]::INTEGER[2]]", "List"]],
  STRUCT: [["{'a': [1], 'b': 'x'}", "Group of values"], ["{'c[]': 1}", "Group of values"], ["row(1, 'a')", "Group of values"]],
  MAP: [["MAP {'a': [1]}", "Group of values"]],
  BLOB: [["'\\x01'::BLOB", "Binary"]],
  GEOMETRY: [["NULL::GEOMETRY", "Geometry"], ["NULL::GEOMETRY('EPSG:4326')", "Geometry (WGS 84)"], ["NULL::GEOMETRY('OGC:CRS84')", "Geometry (WGS 84)"],
    ["NULL::GEOMETRY('EPSG:25832')", "Geometry (EPSG:25832)"]],
  // These keep the engine's word: a plain one would say too little or be wrong.
  INTERVAL: [["INTERVAL 1 DAY", "INTERVAL"]], BIT: [["'101'::BIT", "BIT"]], VARIANT: [["1::VARIANT", "VARIANT"]],
  UNION: [["union_value(k := 1)", "UNION(k INTEGER)"]],
  SQLNULL: [["NULL", '"NULL"']],
};
/** Names the engine has for what is never the type of a column. */
const NO_COLUMN = ["INVALID", "ANY", "STRING_LITERAL", "INTEGER_LITERAL"];

let instance: DuckDBInstance;
beforeAll(async () => { instance = await DuckDBInstance.create(":memory:"); });
afterAll(() => instance.closeSync());

describe("the kind of a column in words", () => {
  it("covers every kind the engine has", () => {
    const kinds = Object.keys(DuckDBTypeId).filter((name) => Number.isNaN(Number(name)));
    expect(Object.keys(KINDS).sort()).toEqual(kinds.filter((name) => !NO_COLUMN.includes(name)).sort());
  });

  it("reads each as the engine writes it", async () => {
    const conn = await instance.connect();
    // The engine knows a coordinate system by its code with this extension.
    await conn.run("LOAD spatial");
    const cases = Object.values(KINDS).flat();
    const described = await conn.runAndReadAll(`DESCRIBE SELECT ${cases.map(([value], i) => `${value} AS c${i}`).join(", ")}`);
    const types = described.getRowObjects().map((row) => String(row.column_type));
    conn.closeSync();
    expect(types.map((type) => [type, columnTypeWords(type)])).toEqual(types.map((type, i) => [type, cases[i][1]]));
  });

  it.each([
    ["GEOMETRY('{\"type\":\"ProjectedCRS\",\n\"name\":\"ETRS89 / UTM zone 32N\",\"id\":{\"authority\":\"EPSG\",\"code\":25832}}')", "Geometry (EPSG:25832)"],
    ["GEOMETRY('{\"type\":\"GeographicCRS\",\"name\":\"WGS 84 (CRS84)\",\"id\":{\"authority\":\"OGC\",\"code\":\"CRS84\"}}')", "Geometry (WGS 84)"],
    ["GEOMETRY('{\"type\":\"ProjectedCRS\",\"name\":\"City grid\"}')", "Geometry (City grid)"],
    ["GEOMETRY('PROJCS[\"Gauss-Krueger zone 3\",\nGEOGCS[\"DHDN\"]]')", "Geometry (Gauss-Krueger zone 3)"],
    ["GEOMETRY('{not json')", "Geometry ({not json)"],
  ])("names the system of a whole definition: %s", (type, words) => {
    expect(columnTypeWords(type)).toBe(words);
  });

  it.each(["POINT_2D", "BOX_2D", "GEOMETRY_KIND", "TIMESTAMPED", "a kind of tomorrow", ""])("keeps the word of a kind it does not know: %s", (type) => {
    expect(columnTypeWords(type)).toBe(type);
  });
});
