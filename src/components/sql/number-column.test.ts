import { describe, expect, it } from "vitest";
import { numberColumn } from "./number-column";

const shown = (type: string, values: (number | string)[]) => values.map(numberColumn(type, values)!).map((s) => s.text);
const cut = (type: string, values: (number | string)[]) => values.map(numberColumn(type, values)!).map((s) => s.cut);

describe("a column of whole numbers", () => {
  it("shows plain digits, a year without a comma, and long ones in full", () => {
    expect(shown("INTEGER", [2025, 0, -12345])).toEqual(["2025", "0", "-12345"]);
    expect(shown("BIGINT", ["2025", "9007199254740993"])).toEqual(["2025", "9007199254740993"]);
    expect(shown("UHUGEINT", ["340282366920938463463374607431768211455"])).toEqual(["340282366920938463463374607431768211455"]);
  });

  it("is told by the kind, of every size", () => {
    for (const type of ["TINYINT", "SMALLINT", "INTEGER", "BIGINT", "HUGEINT", "UTINYINT", "USMALLINT", "UINTEGER", "UBIGINT", "UHUGEINT", "BIGNUM", "FLOAT", "DOUBLE", "DECIMAL(10,4)"]) {
      expect(numberColumn(type, []), type).not.toBeNull();
    }
    for (const type of ["VARCHAR", "BOOLEAN", "DATE", "TIMESTAMP", "INTEGER[]", "STRUCT(a INTEGER)", "GEOMETRY", "JSON", "INTERVAL"]) expect(numberColumn(type, []), type).toBeNull();
  });
});

describe("a column of decimals", () => {
  it.each<[string, string, (number | string)[], string[]]>([
    ["as many decimals as the longest needs", "DOUBLE", [650, 700.5, 12.25], ["650.00", "700.50", "12.25"]],
    ["six at most", "DOUBLE", [13.795881, 13.18021201413428, 13.5], ["13.795881", "13.180212", "13.500000"]],
    ["none where none is needed", "DOUBLE", [650, -3], ["650", "-3"]],
    ["what a FLOAT adds of its own is left out", "FLOAT", [0.10000000149011612, 2], ["0.1", "2.0"]],
    ["a DECIMAL drops the zeros its kind adds", "DECIMAL(10,4)", ["5.2500", "12.0000"], ["5.25", "12.00"]],
    ["a long DECIMAL keeps its digits before the point", "DECIMAL(30,9)", ["123456789012345678.123456789", "-0.000001500", "1.999999900"], ["123456789012345678.123457", "-0.000002", "2.000000"]],
    ["a small one is not shown as 0", "DOUBLE", [1e-9, 0, 1.23456789e-8, 0.5], ["1e-9", "0.0", "1.234568e-8", "0.5"]],
    ["a small DECIMAL either", "DECIMAL(18,9)", ["0.000000004", "0.000000000", "1.5"], ["4e-9", "0.0", "1.5"]],
    ["a very large one is written short", "DOUBLE", [1e25, 1.5], ["1e+25", "1.5"]],
    ["what is no number stands as it came", "DOUBLE", ["NaN", "Infinity", 1.5], ["NaN", "Infinity", "1.5"]],
  ])("%s", (_what, type, values, texts) => expect(shown(type, values)).toEqual(texts));

  it("says which cells left digits out", () => {
    expect(cut("DOUBLE", [13.18021201413428, 13.5, 1e-9, 1.23456789e-8, 1e25])).toEqual([true, false, false, true, false]);
    expect(cut("DECIMAL(18,9)", ["1.123456789", "1.500000000"])).toEqual([true, false]);
  });
});
