import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { boundFromWords } from "@/lib/time-bound";
import { withConnection } from "@/lib/duckdb";
import { testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest } from "@/lib/test-support/geometry";
import { ingestFile } from "./ingest";
import { ident, lit } from "./sql";

/**
 * 31.12.25 is the last day of 2025, and never a day in December 2031. A
 * column that holds something else besides such dates is text, and one with
 * the year in front is the date it always was. With a slash or a dash the
 * column has to say what stands in front, and is text where it does not.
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

/** What a column says with all its values together. */
describe("a date with a short year between slashes or dashes", () => {
  it.each([
    ["the day, as no month is above 12", ["31/12/25", "15/02/26"], ["2025-12-31", "2026-02-15"]],
    ["the day, where one is above 12 among smaller ones", ["01/02/25", "", "31/12/25"], ["2025-02-01", null, "2025-12-31"]],
    ["the day, beside dates with the whole year", ["31/12/2025", "15/02/26"], ["2025-12-31", "2026-02-15"]],
    ["the day, where only a date with the whole year says it", ["01/02/25", "31/12/2025"], ["2025-02-01", "2025-12-31"]],
    ["the month, where a second number is above 12", ["12/31/25", "01/02/25"], ["2025-12-31", "2025-01-02"]],
    ["the year, as no day can be 99", ["99/12/31", "25/02/26"], ["1999-12-31", "2025-02-26"]],
    ["the day after dashes, as no day can be 95", ["31-12-95", "15-02-26"], ["1995-12-31", "2026-02-15"]],
    ["the day after dashes, beside dates with the whole year", ["31-12-2025", "15-02-26"], ["2025-12-31", "2026-02-15"]],
    ["the month after dashes", ["12-31-25", "01-02-25"], ["2025-12-31", "2025-01-02"]],
    ["the year after dashes, as no day can be 99", ["99-12-31", "25-02-26"], ["1999-12-31", "2025-02-26"]],
    ["the year after dashes, beside dates with the whole year", ["2025-12-31", "26-01-15"], ["2025-12-31", "2026-01-15"]],
  ])("has in front %s", async (_, values, days) => {
    expect(await column(values)).toEqual(["DATE", ...days]);
  });

  it("keeps its time of the day", async () => {
    expect(await column(["31/12/25 14:30:10", "15/02/26 08:05:11"])).toEqual(["TIMESTAMP", "2025-12-31 14:30:10", "2026-02-15 08:05:11"]);
    expect(await column(["31/12/25 14:30", "15/02/26 08:05"])).toEqual(["TIMESTAMP", "2025-12-31 14:30:00", "2026-02-15 08:05:00"]);
    expect(await column(["12/31/25 02:30:10 PM", "01/02/25 08:05:11 AM"])).toEqual(["TIMESTAMP", "2025-12-31 14:30:10", "2025-01-02 08:05:11"]);
  });

  it.each([
    ["every number can be a month", ["01/02/25", "03/04/25"]],
    ["every number can be a month, with dashes", ["01-02-25", "03-04-25"]],
    ["no month has such a day", ["31/02/25", "15/02/26"]],
    // The last days of three years, and no three days of December 2031.
    ["the first number can be the day or the year", ["31-12-20", "31-12-21", "31-12-22"]],
    ["the last number can be the day or the year", ["25-12-31", "25-11-30"]],
    ["its values contradict each other", ["99/12/31", "31/12/99"]],
  ])("stays text where %s", async (_, values) => {
    expect(await column(values)).toEqual(["VARCHAR", ...values]);
  });

  it("is looked at beside dates that have points", async () => {
    const text = "Tag;Zeit\n31/12/25;31.12.25 14:30:10\n15/02/26;15.02.26 08:05:11\n";
    expect(await read("Tag", text)).toEqual(["DATE", "2025-12-31", "2026-02-15"]);
    expect(await read("Zeit", text)).toEqual(["TIMESTAMP", "2025-12-31 14:30:10", "2026-02-15 08:05:11"]);
  });
});

it.each([
  ["the whole year at the end, after slashes", ["31/12/2025", "15/02/2026"], ["2025-12-31", "2026-02-15"]],
  ["the year in front, as no day can be 99", ["99.12.31", "25.02.26"], ["1999-12-31", "2025-02-26"]],
  ["the whole year at the end", ["31.12.2025", "15.02.2026"], ["2025-12-31", "2026-02-15"]],
  ["the whole year in front", ["2025-12-31", "2026-02-15"], ["2025-12-31", "2026-02-15"]],
  ["the month in front, as no month is the 31st", ["12.31.25", "11.15.25"], ["2025-12-31", "2025-11-15"]],
  ["a short year that the engine knows itself", ["31.12.95", "15.02.26"], ["1995-12-31", "2026-02-15"]],
])("a date with %s is what it was", async (_, values, days) => {
  expect(await column(values)).toEqual(["DATE", ...days]);
});

/** The box of a time filter takes such a date too, one alone. */
describe("a date typed in a filter", () => {
  it.each(["31.12.25", "3.4.24", "31.12.2025", "31/12/25", "12/31/25", "31/12/2025", "12/31/2025", "99/12/31", "2025/12/31", "31-12-95", "31-12-2025", "12-31-25",
    "05-06-99", "99-12-31", "12.31.25", "99.12.31", "01.02.68", "01.02.69", "01.02.70", "01.02.00"])("means the day that an import reads in %s", async (written) => {
    const [kind, day] = await column([written]);
    expect(kind).toBe("DATE");
    expect(boundFromWords(written)).toBe(day);
  });

  it.each(["25-12-31", "31-12-25", "01/02/25", "01-02-25", "31.02.25", "31/02/25", "13/13/25"])("is none in %s, which an import leaves as text", async (written) => {
    expect(await column([written])).toEqual(["VARCHAR", written]);
    expect(boundFromWords(written)).toBeNull();
  });

  it("is none where an import has to guess which number is the month", async () => {
    for (const written of ["01/02/2025", "01-02-2025"]) {
      expect((await column([written]))[0]).toBe("DATE");
      expect(boundFromWords(written)).toBeNull();
    }
  });
});
