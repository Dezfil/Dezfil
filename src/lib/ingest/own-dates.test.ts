import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { withConnection } from "@/lib/duckdb";
import type { DateReading } from "@/lib/csv-columns";
import { cleanupGeometryTest, setupGeometryTest } from "@/lib/test-support/geometry";
import { readCsv } from "./csv-reading";
import type { HeldColumns } from "./csv-record";
import { ident } from "./sql";

/**
 * A column of dates is what its own values say, whatever stands beside it. The
 * engine takes one way of writing for a whole file, so the file with one
 * column alone is the measure here for that column beside every other.
 */

let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

const DAYS = [["31", "12", "2025"], ["15", "02", "2026"], ["03", "04", "2024"]] as const;
const days = (write: (d: string, m: string, y: string, short: string) => string, times: readonly string[] = ["", "", ""]) =>
  DAYS.map(([d, m, y], i) => write(d, m, y, y.slice(2)) + times[i]);
const CLOCK = [" 14:30:10", " 08:05:11", " 09:15:00"], NOON = [" 02:30:10 PM", " 08:05:11 AM", " 09:15:00 AM"];
const WRITINGS: Record<string, string[]> = {
  "2025-12-31": days((d, m, y) => `${y}-${m}-${d}`),
  "2025/12/31": days((d, m, y) => `${y}/${m}/${d}`),
  "2025.12.31": days((d, m, y) => `${y}.${m}.${d}`),
  "31.12.2025": days((d, m, y) => `${d}.${m}.${y}`),
  "31/12/2025": days((d, m, y) => `${d}/${m}/${y}`),
  "31-12-2025": days((d, m, y) => `${d}-${m}-${y}`),
  "31 12 2025": days((d, m, y) => `${d} ${m} ${y}`),
  "12.31.2025": days((d, m, y) => `${m}.${d}.${y}`),
  "12/31/2025": days((d, m, y) => `${m}/${d}/${y}`),
  "31.12.25": days((d, m, _, y) => `${d}.${m}.${y}`),
  "12.31.25": days((d, m, _, y) => `${m}.${d}.${y}`),
  "31/12/25": days((d, m, _, y) => `${d}/${m}/${y}`),
  "12/31/25": days((d, m, _, y) => `${m}/${d}/${y}`),
  "12-31-25": days((d, m, _, y) => `${m}-${d}-${y}`),
  "31 12 99": ["31 12 99", "15 02 26", "03 04 24"],
  "24/4/3 behind 99/12/31": ["99/12/31", "26/2/15", "24/4/3"],
  "31-12-99": ["31-12-99", "15-02-26", "03-04-24"],
  "99.12.31": ["99.12.31", "26.02.15", "24.04.03"],
  "1.2.2025": ["1.2.2025", "13.4.2025", "5.6.2024"],
  "31.12.25 beside whole years": ["31.12.25", "15.02.2026", "03.04.24"],
  "2025-12-31 14:30:10": days((d, m, y) => `${y}-${m}-${d}`, CLOCK),
  "2025-12-31T14:30": days((d, m, y) => `${y}-${m}-${d}`, ["T14:30", "T08:05", "T09:15"]),
  "31.12.2025 14:30:10": days((d, m, y) => `${d}.${m}.${y}`, CLOCK),
  "31/12/2025 14:30:10": days((d, m, y) => `${d}/${m}/${y}`, CLOCK),
  "31.12.25 14:30:10": days((d, m, _, y) => `${d}.${m}.${y}`, CLOCK),
  "12/31/2025 02:30:10 PM": days((d, m, y) => `${m}/${d}/${y}`, NOON),
  "31.12.2025 14:30": days((d, m, y) => `${d}.${m}.${y}`, [" 14:30", " 08:05", " 09:15"]),
  "12/31/2025 14:30:10": days((d, m, y) => `${m}/${d}/${y}`, CLOCK),
  // What no column alone is a date by stays text beside dates too.
  "01/02/25": ["01/02/25", "03/04/25", "05/06/24"],
  "25-12-31": ["25-12-31", "25-11-30", "24-10-29"],
  "03 04 26": ["03 04 26", "05 06 26", "01 02 24"],
  "30.02.2025": ["30.02.2025", "15.02.2026", "03.04.2024"],
  "a word": ["31.12.2025", "k. A.", "03.04.2024"],
  "2025-12-31T14:30:10Z": days((d, m, y) => `${y}-${m}-${d}`, ["T14:30:10Z", "T08:05:11Z", "T09:15:00Z"]),
};

/** What the columns of a file are, kinds and values. */
async function read(columns: Record<string, readonly string[]>, held?: Partial<HeldColumns>) {
  const names = Object.keys(columns), file = path.join(dir, "tage.csv");
  await writeFile(file, [names.join(";"), ...columns[names[0]].map((_, i) => names.map((name) => columns[name][i]).join(";"))].join("\n") + "\n");
  return withConnection(async (conn) => {
    const reading = await readCsv(conn, file, held && { names, texts: [], commas: [], unsettled: [], decimals: [], numbers: [], dates: [], readings: {}, recorded: true, types: {}, ...held });
    // As an import does it: asked for a text, the engine gives the one in the file.
    await conn.run(`CREATE OR REPLACE TEMP TABLE tage AS SELECT * FROM ${reading.from}`);
    const rows = (await conn.runAndReadAll(`SELECT ${names.map((name) => `CAST(${ident(name)} AS VARCHAR)`).join(", ")} FROM tage`)).getRows();
    return { ...Object.fromEntries(names.map((name, i) => [name, [reading.columns.find((column) => column.name === name)!.type, ...rows.map((row) => row[i])]])), readings: reading.readings } as Record<string, unknown[]> & { readings: Record<string, DateReading> };
  });
}

describe("a column of dates beside another one", () => {
  it.each(Object.entries(WRITINGS))("%s is what it is in a file of its own", async (writing, values) => {
    const { a: alone } = await read({ a: values });
    for (const [other, beside] of Object.entries(WRITINGS)) {
      if (other === writing) continue;
      expect.soft((await read({ b: beside, a: values })).a, `behind ${other}`).toEqual(alone);
      expect.soft((await read({ a: values, b: beside })).a, `before ${other}`).toEqual(alone);
    }
  }, 60_000);

  it("keeps no year of the first century, alone or beside a whole one", async () => {
    for (const [writing, whole] of [["31 12 99", "31 12 2025"], ["24/4/3 behind 99/12/31", "2025/12/31"], ["99.12.31", "2025.12.31"], ["12.31.25", "12.31.2025"]]) {
      const { a } = await read({ b: WRITINGS[whole] ?? [], a: WRITINGS[writing] });
      expect([writing, a[0], ...a.slice(1).map((day) => String(day).slice(0, 2)).filter((century) => century === "00")]).toEqual([writing, "DATE"]);
    }
  });

  it("is read so with several ways of writing in one file, in every row", async () => {
    const { a, b, c, d } = await read({ a: WRITINGS["2025-12-31"], b: WRITINGS["31.12.25"], c: WRITINGS["12/31/2025"], d: WRITINGS["31/12/2025 14:30:10"] });
    const same = ["DATE", "2025-12-31", "2026-02-15", "2024-04-03"];
    expect([a, b, c]).toEqual([same, same, same]);
    expect(d).toEqual(["TIMESTAMP", "2025-12-31 14:30:10", "2026-02-15 08:05:11", "2024-04-03 09:15:00"]);
  });

  it.each<[string, string[], string[]]>([
    ["points", ["31.12.2025 08:30", "15.02.2026 17:05"], ["2025-12-31 08:30:00", "2026-02-15 17:05:00"]],
    ["points and a short year", ["31.12.25 8:30", "15.02.68 17:05"], ["2025-12-31 08:30:00", "1968-02-15 17:05:00"]],
    ["slashes, the day first", ["31/12/2025 08:30", "01/02/2026 17:05"], ["2025-12-31 08:30:00", "2026-02-01 17:05:00"]],
    ["slashes, the month first", ["12/31/2025 8:30", "01/02/2026 17:05"], ["2025-12-31 08:30:00", "2026-01-02 17:05:00"]],
    ["the noon of the English", ["12/31/2025 8:30 AM", "01/02/2026 5:05 PM"], ["2025-12-31 08:30:00", "2026-01-02 17:05:00"]],
    ["the noon of the English, the day first", ["31/12/2025 8:30 AM", "01/02/2026 5:05 PM"], ["2025-12-31 08:30:00", "2026-02-01 17:05:00"]],
    ["seconds in some rows", ["31.12.2025 08:30", "15.02.2026 17:05:09"], ["2025-12-31 08:30:00", "2026-02-15 17:05:09"]],
  ])("is a time without its seconds too, with %s", async (_, values, times) => {
    for (const beside of [[], ["2025-12-31", "2026-02-15"]]) expect((await read({ a: values, ...(beside.length ? { b: beside } : null) })).a).toEqual(["TIMESTAMP", ...times]);
  });

  it("stays text where a time is none", async () => {
    for (const values of [["31.12.2025 08:30", "15.02.2026 25:05"], ["31.12.2025 08:30", "15.02.2026 08:60"], ["1.2.3 08:30", "4.5.6 09:30"],
      // Nothing says which number is the day, and with a noon it may be either.
      ["03/04/2025 8:30 AM", "05/06/2025 5:05 PM"]])
      expect((await read({ a: values })).a).toEqual(["VARCHAR", ...values]);
  });

  it("has the years from 50 in the century before, alone, beside others and in the last row", async () => {
    const born = ["31.12.68", "15.02.55", "01.05.50", "01.05.49", "29.02.64", "29.02.00", "03.04.99"];
    const days = ["1968-12-31", "1955-02-15", "1950-05-01", "2049-05-01", "1964-02-29", "2000-02-29", "1999-04-03"];
    expect((await read({ a: born })).a).toEqual(["DATE", ...days]);
    expect((await read({ b: days, a: born })).a).toEqual(["DATE", ...days]);
    expect((await read({ b: days, a: born.map((day) => day.replaceAll(".", "/")) })).a).toEqual(["DATE", ...days]);
    const many = Array<string>(25_000).fill("31.12.25");
    expect((await read({ a: [...many, "31.12.68"] })).a.at(-1)).toBe("1968-12-31");
    // A year that is written whole is that year.
    expect((await read({ a: ["31.12.2068", "31.12.68"] })).a).toEqual(["DATE", "2068-12-31", "1968-12-31"]);
  });

  it("is text where a word stands far below the first rows", async () => {
    const many = Array<string>(25_000), { b } = await read({ a: [...many.fill("2025-12-31"), "2025-12-31"], b: [...Array<string>(25_000).fill("31.12.2025"), "k. A."] });
    expect([b[0], b.at(-1)]).toEqual(["VARCHAR", "k. A."]);
  });
});

describe("a refresh", () => {
  const month = { a: "month" } as const, both = ["01/02/2025", "03/04/2025", "05/06/2024"];

  it("keeps a dataset's texts as texts, beside any dates", async () => {
    expect((await read({ b: WRITINGS["2025-12-31"], a: WRITINGS["31.12.2025"] }, { texts: ["a"] })).a[0]).toBe("VARCHAR");
  });

  it.each(["2025-12-31", "31.12.25", "a word"])("reads a column that every number can be a month in as it was read before, beside %s", async (other) => {
    for (const columns of [{ a: both }, { a: both, b: WRITINGS[other] }, { b: WRITINGS[other], a: both }] as Record<string, string[]>[])
      expect(await read(columns, { dates: ["a"], readings: month })).toMatchObject({ a: ["DATE", "2025-01-02", "2025-03-04", "2024-05-06"], readings: month });
  });

  it("reads it as the file says where that says something else", async () => {
    expect((await read({ a: ["31/12/2025", "15/02/2026"] }, { dates: ["a"], readings: month })).a).toEqual(["DATE", "2025-12-31", "2026-02-15"]);
  });

  it("makes no year of a day that nothing tells, where it was read between points", async () => {
    const open = ["03/04/26", "05/06/26"];
    expect((await read({ a: open }, { dates: ["a"] })).a).toEqual(["VARCHAR", ...open]);
    // As a dataset from before has it, or one that remembers the year in front.
    for (const held of [{ recorded: false }, { readings: { a: "year" } as const }])
      expect((await read({ a: open }, { dates: ["a"], ...held })).a).toEqual(["DATE", "2003-04-26", "2005-06-26"]);
  });

  it("remembers what stands in front, also where it is a whole year", async () => {
    expect((await read({ a: WRITINGS["2025-12-31"], b: WRITINGS["31/12/2025"], c: WRITINGS["31.12.2025"] })).readings).toEqual({ a: "year", b: "day" });
    expect((await read({ b: WRITINGS["31/12/2025"], a: WRITINGS["2025-12-31"] })).readings).toEqual({ a: "year", b: "day" });
  });

  it("leaves the times of a dataset times, where all of them are midnight now", async () => {
    expect((await read({ b: WRITINGS["31.12.2025"], a: WRITINGS["2025-12-31"] }, { dates: ["a"], types: { a: "TIMESTAMP" } })).a[0]).toBe("TIMESTAMP");
  });
});
