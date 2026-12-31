import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import { testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest } from "@/lib/test-support/geometry";
import { ingestFile } from "./ingest";
import { ident, lit } from "./sql";

/**
 * 31.12.25 is the last day of 2025, and never a day in December 2031. A
 * column that holds something else besides such dates is text, and one with
 * the year in front is the date it always was.
 */

let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

/** A column's kind and its values, from a file with a name in front of each. */
async function read(name: string, text: string) {
  const file = path.join(dir, "tage.csv");
  await writeFile(file, text);
  const table = await ingestFile(testAccountScope(), file, "tage.csv");
  const from = `read_parquet(${lit(path.join(dataDir(), table.file))})`;
  return withConnection(async (conn) => {
    const [kind] = (await conn.runAndReadAll(`DESCRIBE SELECT ${ident(name)} FROM ${from}`)).getRowObjects();
    const rows = (await conn.runAndReadAll(`SELECT CAST(${ident(name)} AS VARCHAR) FROM ${from}`)).getRowsJson();
    return [String(kind.column_type), ...rows.map(([value]) => value)];
  });
}
const column = (values: readonly string[], separator = ";") => read("Tag", [`Ort${separator}Tag`, ...values.map((value) => `Zoo${separator}${value}`)].join("\n") + "\n");

describe("a date with a short year", () => {
  it.each([
    ["with days the engine takes for years", ["31.12.25", "15.02.26", "3.4.24"], ["2025-12-31", "2026-02-15", "2024-04-03"]],
    ["with years of the century before", ["31.12.25", "15.02.99"], ["2025-12-31", "1999-02-15"]],
    ["with empty cells and spaces", ["31.12.25", "", " 15.02.26 "], ["2025-12-31", null, "2026-02-15"]],
    ["beside dates with the whole year", ["31.12.2025", "15.02.26"], ["2025-12-31", "2026-02-15"]],
  ])("is day, month and year, %s", async (_, values, days) => {
    expect(await column(values)).toEqual(["DATE", ...days]);
  });

  it("is the same in a file with commas", async () => {
    expect(await column(["31.12.25", "15.02.26"], ",")).toEqual(["DATE", "2025-12-31", "2026-02-15"]);
  });

  it("is the same under a line that names the separator, and beside numbers with a decimal comma", async () => {
    const text = "sep=;\nTag;wert\n31.12.25;1,5\n15.02.26;2,5\n";
    expect(await read("Tag", text)).toEqual(["DATE", "2025-12-31", "2026-02-15"]);
    expect(await read("wert", text)).toEqual(["DOUBLE", "1.5", "2.5"]);
  });

  it("is the same in a second column whose neighbor has the whole year", async () => {
    expect(await read("Bis", "Von;Bis\n31.12.2025;01.01.26\n15.02.2026;16.02.26\n")).toEqual(["DATE", "2026-01-01", "2026-02-16"]);
  });

  it("keeps its time of the day", async () => {
    expect(await column(["31.12.25 14:30:10", "15.02.26 08:05:11"])).toEqual(["TIMESTAMP", "2025-12-31 14:30:10", "2026-02-15 08:05:11"]);
    expect(await column(["31.12.25 14:30:10.5", "15.02.26 08:05:11.25"])).toEqual(["TIMESTAMP", "2025-12-31 14:30:10.5", "2026-02-15 08:05:11.25"]);
  });

  it("stays text in a column with a day that no month has", async () => {
    expect(await column(["31.02.25", "15.02.26"])).toEqual(["VARCHAR", "31.02.25", "15.02.26"]);
  });

  it("stays text where a word stands far below the first rows", async () => {
    const [kind, ...values] = await column([...Array<string>(25_000).fill("31.12.25"), "k. A."]);
    expect([kind, values.length, values[0], values.at(-1)]).toEqual(["VARCHAR", 25_001, "31.12.25", "k. A."]);
  });
});

it.each([
  ["the year in front, as no day can be 99", ["99.12.31", "25.02.26"], ["1999-12-31", "2025-02-26"]],
  ["the whole year at the end", ["31.12.2025", "15.02.2026"], ["2025-12-31", "2026-02-15"]],
  ["the whole year in front", ["2025-12-31", "2026-02-15"], ["2025-12-31", "2026-02-15"]],
  ["the month in front, as no month is the 31st", ["12.31.25", "11.15.25"], ["2025-12-31", "2025-11-15"]],
  ["a short year that the engine knows itself", ["31.12.95", "15.02.26"], ["1995-12-31", "2026-02-15"]],
])("a date with %s is what it was", async (_, values, days) => {
  expect(await column(values)).toEqual(["DATE", ...days]);
});
