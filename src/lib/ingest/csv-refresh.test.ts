import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import { geometryRevision } from "@/lib/geometry/read";
import { inspectGeometry, setGeometry } from "@/lib/geometry/service";
import type { DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { forgetCsvRecord } from "@/lib/test-support/csv-record";
import { cleanupGeometryTest, setupGeometryTest } from "@/lib/test-support/geometry";
import { ingestFile } from "./ingest";
import { importFromUrl } from "./remote";
import { refreshTable } from "./refresh";
import { ident, lit } from "./sql";

/**
 * A dataset keeps the reading it was imported with: refreshed from the file
 * it came from, no column changes its kind, no value and no place, whether
 * the geometry was found or chosen by hand.
 */

let remote: string, dir: string;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => {
  const { Readable } = await import("node:stream");
  return { statusCode: 200, headers: { "content-type": "text/csv" }, body: Readable.from([remote]) };
}) }));
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

const scope = () => testAccountScope();
const fromLink = async (text: string) => { remote = text; return (await importFromUrl(scope(), "https://fixture.test/daten.csv")).tables[0]; };
const fileOf = (table: DataTable) => path.join(dataDir(), table.file);

/** Everything a dataset holds: each column's kind and every value. */
async function held(table: DataTable) {
  const from = `read_parquet(${lit(fileOf(table))})`;
  return withConnection(async (conn) => {
    const kinds = Object.fromEntries((await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects().map((c) => [String(c.column_name), String(c.column_type)]));
    const values = Object.entries(kinds).map(([name, kind]) => kind.startsWith("GEOMETRY") ? `ST_AsText(${ident(name)})` : kind === "DOUBLE" ? ident(name) : `CAST(${ident(name)} AS VARCHAR)`);
    return { kinds, rows: (await conn.runAndReadAll(`SELECT ${values.join(", ")} FROM ${from}`)).getRowsJson() };
  });
}
/** The dataset as it was imported before numbers with a decimal comma were
 * known: the same rows, with these columns as the texts in the file. */
async function asBefore(table: DataTable, texts: string[]) {
  const file = fileOf(table), earlier = `${file}.earlier`;
  const written = texts.map((name) => `replace(CAST(${ident(name)} AS VARCHAR), '.', ',') AS ${ident(name)}`);
  await withConnection((conn) => conn.run(`COPY (SELECT * REPLACE (${written.join(", ")}) FROM read_parquet(${lit(file)})) TO ${lit(earlier)} (FORMAT PARQUET)`));
  await rm(file); await rename(earlier, file);
  forgetCsvRecord(table);
}

const DEGREES = "ort;lon;lat;wert\nZoo;13,3301;52,5102;1.234,5\nMitte;13,41;52,52;7\n";
const METRES = "ort;ost;nord;wert\nZoo;391779,25;5820072,5;1,5\nMitte;392779,75;5821072,25;2\n";

it.each([["lon", "lat"], ["Längengrad", "Breitengrad"], ["Laengengrad", "Breitengrad"]])("finds and places coordinates with a decimal comma, in %s and %s", async (lon, lat) => {
  const file = path.join(dir, "orte.csv");
  await writeFile(file, DEGREES.replace("lon;lat", `${lon};${lat}`));
  const table = await ingestFile(scope(), file, "orte.csv");
  expect(table).toMatchObject({ geometryType: "POINT", rowCount: 2, geometryRecord: { format: "pair", columns: [lon, lat], signal: "name" } });
  const { kinds, rows } = await held(table);
  expect(kinds).toMatchObject({ ort: "VARCHAR", [lon]: "DOUBLE", [lat]: "DOUBLE", wert: "DOUBLE" });
  expect(rows).toEqual([["Zoo", 13.3301, 52.5102, 1234.5, "POINT (13.3301 52.5102)"], ["Mitte", 13.41, 52.52, 7, "POINT (13.41 52.52)"]]);
});

describe("refreshed from the file it came from", () => {
  it("a dataset with a geometry that was found changes nothing", async () => {
    const table = await fromLink(DEGREES), before = await held(table);
    expect(before.kinds.wert).toBe("DOUBLE");
    expect(await held(await refreshTable(scope(), table.name))).toEqual(before);
  });

  it("a dataset with a geometry chosen by hand changes nothing", async () => {
    const table = await fromLink(METRES);
    await setGeometry(scope(), table.name, geometryRevision(table), { format: "pair", columns: ["ost", "nord"], epsg: 25833 });
    const set = await current(table), before = await held(set);
    expect(before.kinds).toMatchObject({ ost: "DOUBLE", nord: "DOUBLE", wert: "DOUBLE" });
    expect(before.rows[0].at(-1)).toMatch(/^POINT \(13\.\d+ 52\.\d+\)$/);

    const refreshed = await refreshTable(scope(), table.name);
    expect(refreshed.file).not.toBe(set.file);
    expect(await held(refreshed)).toEqual(before);
    expect(refreshed.geometryRecord).toMatchObject({ signal: "manual", columns: ["ost", "nord"], unreadableCount: 0 });
  });

  it.each([["nothing chosen", false], ["a geometry chosen by hand", true]])("a dataset imported before keeps its texts, with %s", async (_, chosen) => {
    const table = await fromLink('ort;form;wert\nZoo;POINT (13.3 52.5);1,5\nMitte;POINT (13.4 52.6);2,5\n');
    if (chosen) await setGeometry(scope(), table.name, geometryRevision(table), { format: "wkt", columns: ["form"] });
    const now = await current(table);
    await asBefore(now, ["wert"]);
    const before = await held(now);
    expect(before.kinds.wert).toBe("VARCHAR");
    expect(await held(await refreshTable(scope(), table.name))).toEqual(before);
    // And once more, from what the refresh itself wrote.
    expect(await held(await refreshTable(scope(), table.name))).toEqual(before);
  });

  it("a dataset imported with its numbers cut at their commas stays that way", async () => {
    const table = await fromLink("lat;lon\n52,5;13,4\n51,25;7,5\n");
    expect((await held(table)).kinds).toMatchObject({ lat: "DOUBLE", lon: "DOUBLE" });
    await withConnection(async (conn) => {
      const csv = path.join(dir, "cut.csv");
      await writeFile(csv, remote);
      await rm(fileOf(table));
      await conn.run(`COPY (SELECT * FROM read_csv(${lit(csv)})) TO ${lit(fileOf(table))} (FORMAT PARQUET)`);
    });
    forgetCsvRecord(table);
    const before = await held(table);
    expect(Object.keys(before.kinds)).toEqual(["column0", "column1", "column2"]);
    expect(await held(await refreshTable(scope(), table.name))).toEqual(before);
  });
});

describe("a column of texts stays one, whatever the file brings", () => {
  it.each([
    ["a value that settles the comma of the others", "ort;wert\nZoo;1,234\nMitte;2,345\n", "ort;wert\nZoo;1,234\nMitte;2,345\nPark;3,5\n",
      [["Zoo", "1,234"], ["Mitte", "2,345"], ["Park", "3,5"]]],
    ["no word any more among its numbers", "ort;wert\nZoo;1,5\nMitte;k. A.\n", "ort;wert\nZoo;1,5\nMitte;2,5\n", [["Zoo", "1,5"], ["Mitte", "2,5"]]],
    ["numbers where it had nothing", "ort;wert\nZoo;\nMitte;\n", "ort;wert\nZoo;1,5\nMitte;2,5\n", [["Zoo", "1,5"], ["Mitte", "2,5"]]],
  ])("%s", async (_, before, after, rows) => {
    const table = await fromLink(before);
    expect((await held(table)).kinds.wert).toBe("VARCHAR");
    remote = after;
    expect(await held(await refreshTable(scope(), table.name))).toEqual({ kinds: { ort: "VARCHAR", wert: "VARCHAR" }, rows });
  });

  it("under a geometry chosen by hand, which is made of it as before", async () => {
    const table = await fromLink("ort;a;b\nZoo;13,401;52,512\n");
    await setGeometry(scope(), table.name, geometryRevision(table), { format: "pair", columns: ["a", "b"] });
    remote = "ort;a;b\nZoo;13,401;52,512\nMitte;13,4;52,5\n";
    const { kinds, rows } = await held(await refreshTable(scope(), table.name));
    expect(kinds).toMatchObject({ a: "VARCHAR", b: "VARCHAR" });
    expect(rows).toEqual([["Zoo", "13,401", "52,512", "POINT (13.401 52.512)"], ["Mitte", "13,4", "52,5", "POINT (13.4 52.5)"]]);
  });

  it("and a column that is new in the file is read as on an import", async () => {
    const table = await fromLink("ort;wert\nZoo;1,234\n");
    remote = "ort;wert;neu\nZoo;1,234;1,5\n";
    expect((await held(await refreshTable(scope(), table.name))).kinds).toEqual({ ort: "VARCHAR", wert: "VARCHAR", neu: "DOUBLE" });
  });
});

describe("a column of numbers with a decimal comma stays one", () => {
  const refreshed = async (table: DataTable, text: string) => { remote = text; return refreshTable(scope(), table.name); };
  /** Which columns are text for this time, and the value that made them so. */
  const asText = (table: DataTable) => (table.sourceParams!.csvColumns as { asText: unknown }).asText;

  it("after a file with a word in it, which makes it text for that time only", async () => {
    const table = await fromLink(DEGREES), before = await held(table);
    expect(asText(table)).toEqual([]);
    const spoiled = await refreshed(table, DEGREES.replace("52,52;7", "k. A.;7"));
    expect((await held(spoiled)).kinds).toMatchObject({ lon: "DOUBLE", lat: "VARCHAR", wert: "DOUBLE" });
    expect([spoiled.geometryColumn, asText(spoiled)]).toEqual([null, [{ column: "lat", value: "k. A." }]]);
    // The same once more: it is still the file that is wrong.
    expect(asText(await refreshed(table, DEGREES.replace("52,52;7", "n/a;7")))).toEqual([{ column: "lat", value: "n/a" }]);
    const right = await refreshed(table, DEGREES);
    expect(await held(right)).toEqual(before);
    expect([right.geometryType, asText(right)]).toEqual(["POINT", []]);
  });

  it("under a geometry chosen by hand", async () => {
    const table = await fromLink(METRES);
    await setGeometry(scope(), table.name, geometryRevision(table), { format: "pair", columns: ["ost", "nord"], epsg: 25833 });
    const before = await held(await current(table));
    const spoiled = await refreshed(table, METRES.replace("392779,75", "fehlt"));
    expect((await held(spoiled)).kinds).toMatchObject({ ost: "VARCHAR", nord: "DOUBLE", wert: "DOUBLE" });
    expect(asText(spoiled)).toEqual([{ column: "ost", value: "fehlt" }]);
    expect(await held(await refreshed(table, METRES))).toEqual(before);
  });

  it.each([
    ["three decimals in every value", "ort;wert\nZoo;1,234\nMitte;2,345\n", [["Zoo", 1.234], ["Mitte", 2.345]]],
    ["points before the thousands, and no comma", "ort;wert\nZoo;1.234\nMitte;5.678\n", [["Zoo", 1234], ["Mitte", 5678]]],
    ["no value at all", "ort;wert\nZoo;\nMitte;\n", [["Zoo", null], ["Mitte", null]]],
  ])("with %s", async (_, text, rows) => {
    const table = await fromLink("ort;wert\nZoo;1.234,5\nMitte;2,5\n");
    expect(await held(await refreshed(table, text))).toEqual({ kinds: { ort: "VARCHAR", wert: "DOUBLE" }, rows });
  });

  it("with three decimals in every value, in a dataset that was imported before", async () => {
    const table = await fromLink("ort;wert\nZoo;1,5\nMitte;2,5\n");
    forgetCsvRecord(table);
    const unclear = "ort;wert\nZoo;1,234\nMitte;2,345\n", numbers = (of: DataTable) => (of.sourceParams!.csvColumns as { commaNumbers: string[] }).commaNumbers;
    // The same file says the same again, and never that the comma is settled.
    for (let turn = 0; turn < 2; turn += 1) {
      const now = await refreshed(table, unclear);
      expect([(await held(now)).rows, numbers(now)]).toEqual([[["Zoo", 1.234], ["Mitte", 2.345]], []]);
    }
    // So a file with decimal points is not read in thousands.
    expect((await held(await refreshed(table, "ort;wert\nZoo;12.345\nMitte;23.456\n"))).rows).toEqual([["Zoo", 12.345], ["Mitte", 23.456]]);
    const settled = await refreshed(table, "ort;wert\nZoo;1,5\nMitte;2,345\n");
    expect([(await held(settled)).rows, numbers(settled)]).toEqual([[["Zoo", 1.5], ["Mitte", 2.345]], ["wert"]]);
  });

  it("and one of whole numbers is no text for good either", async () => {
    const table = await fromLink("ort;wert\nZoo;7\nMitte;8\n");
    const unclear = await refreshed(table, "ort;wert\nZoo;1,234\nMitte;2,345\n");
    expect((await held(unclear)).kinds.wert).toBe("VARCHAR");
    expect(asText(unclear)).toEqual([{ column: "wert", value: null }]);
    expect((await held(await refreshed(table, "ort;wert\nZoo;1,5\nMitte;2,345\n"))).rows).toEqual([["Zoo", 1.5], ["Mitte", 2.345]]);
  });

  it("and a number with a decimal point keeps its point", async () => {
    const table = await fromLink("ort;wert\nZoo;1.5\nMitte;2.25\n");
    forgetCsvRecord(table);
    for (let turn = 0; turn < 2; turn += 1)
      expect((await held(await refreshed(table, "ort;wert\nZoo;1.234\nMitte;5.678\n"))).rows).toEqual([["Zoo", 1.234], ["Mitte", 5.678]]);
  });
});

it("reads the short dates of a dataset right that has them wrong", async () => {
  const table = await fromLink("ort;tag\nZoo;31.12.25\nMitte;15.02.26\n");
  expect((await held(await refreshTable(scope(), table.name))).rows).toEqual([["Zoo", "2025-12-31"], ["Mitte", "2026-02-15"]]);
});

describe("dates written in several ways in one file", () => {
  const DAYS = ["31.12.25,12/31/2025,2025-12-31", "30.12.25,12/30/2025,2025-12-30", "01.12.25,12/01/2025,2025-12-01"];
  const FILE = `points,slashes,lines,riders\n${DAYS.map((days, i) => `${days},${i}`).join("\n")}\n`;
  const RIGHT = ["2025-12-31", "2025-12-30", "2025-12-01"];
  const column = (rows: unknown[][], at: number) => rows.map((row) => row[at]);

  it("are three columns of dates in an import", async () => {
    const { kinds, rows } = await held(await fromLink(FILE));
    expect(kinds).toMatchObject({ points: "DATE", slashes: "DATE", lines: "DATE" });
    for (const at of [0, 1, 2]) expect(column(rows, at)).toEqual(RIGHT);
  });

  it("are right between points after a refresh of a dataset from before, and the others keep their kind", async () => {
    const table = await fromLink(FILE), csv = path.join(dir, "before.csv");
    // As the engine alone reads the file, which is how it was imported.
    await writeFile(csv, FILE);
    await withConnection((conn) => conn.run(`COPY (SELECT * FROM read_csv(${lit(csv)})) TO ${lit(fileOf(table))} (FORMAT PARQUET)`));
    forgetCsvRecord(table);
    const before = await held(table);
    expect(before.kinds).toMatchObject({ points: "DATE", slashes: "VARCHAR", lines: "TIMESTAMP" });
    expect(column(before.rows, 0)).toEqual(["2031-12-25", "2030-12-25", "2001-12-25"]);
    const { kinds, rows } = await held(await refreshTable(scope(), table.name));
    expect(kinds).toEqual(before.kinds);
    expect([0, 1, 2].map((at) => column(rows, at)[0])).toEqual(["2025-12-31", "12/31/2025", "2025-12-31 00:00:00"]);
    expect(column(rows, 0)).toEqual(RIGHT);
  });
});

describe("a column of dates with a short year stays one", () => {
  const file = (...days: string[]) => `ort;tag\n${days.map((day) => `Zoo;${day}\n`).join("")}`;
  const days = async (table: DataTable) => { const { kinds, rows } = await held(table); return [kinds.tag, ...rows.map(([, day]) => day)]; };
  const refreshed = async (table: DataTable, ...of: string[]) => { remote = file(...of); return days(await refreshTable(scope(), table.name)); };

  it.each([
    ["the day in front", ["31/12/25", "01/02/26"], "2026-04-03"],
    ["the day in front of whole years", ["31/12/2025", "01/02/2026"], "2026-04-03"],
    ["the month in front", ["12/31/25", "01/02/26"], "2026-03-04"],
  ])("with %s, also after a file that does not say it", async (_, first, then) => {
    const table = await fromLink(file(...first));
    for (let turn = 0; turn < 2; turn += 1) expect(await refreshed(table, "03/04/26")).toEqual(["DATE", then]);
  });

  it("as a file that says otherwise has it", async () => {
    const table = await fromLink(file("31/12/25"));
    expect(await refreshed(table, "12/31/25", "01/02/26")).toEqual(["DATE", "2025-12-31", "2026-01-02"]);
  });

  it("with the year in front, where that is how it was read before", async () => {
    const table = await fromLink(file("2025-12-31", "2026-02-15"));
    forgetCsvRecord(table);
    for (let turn = 0; turn < 2; turn += 1) expect(await refreshed(table, "25-12-31", "25-11-30")).toEqual(["DATE", "2025-12-31", "2025-11-30"]);
  });

  it("and is right now where it was wrong before and the file says it", async () => {
    const table = await fromLink(file("2031-12-25"));
    forgetCsvRecord(table);
    expect(await refreshed(table, "31/12/25", "15/02/26")).toEqual(["DATE", "2025-12-31", "2026-02-15"]);
  });

  it("while a column that is no date yet waits for a file that says it", async () => {
    const table = await fromLink(file("25-12-31"));
    expect(await days(table)).toEqual(["VARCHAR", "25-12-31"]);
    expect(await refreshed(table, "25-12-31", "99-12-31")).toEqual(["DATE", "2025-12-31", "1999-12-31"]);
  });
});

describe("a column of dates that is text in this file", () => {
  const file = (...days: string[]) => `ort;tag\n${days.map((day) => `Zoo;${day}\n`).join("")}`;
  const read = async (table: DataTable, ...of: string[]) => {
    remote = file(...of);
    const now = await refreshTable(scope(), table.name);
    return { table: now, tag: (await held(now)).kinds.tag, asText: (now.sourceParams!.csvColumns as { asText: unknown }).asText };
  };
  const dates = (value: string | null) => [{ column: "tag", value, dates: true }];

  it.each([
    ["a word", ["31.12.2025", "15.02.2026"], ["31.12.2025", "k. A."], "k. A."],
    ["a word behind the year in front", ["2025-12-31", "2026-02-15"], ["2025-12-31", "k. A.", "n/a"], "k. A."],
    ["a word in a column with short years", ["31.12.25", "15.02.26"], ["k. A.", "31.12.25"], "k. A."],
    ["a word in a column of times", ["2025-12-31 10:15:00", "2026-02-15 08:00:00"], ["2025-12-31 10:15:00", "offen"], "offen"],
    ["a date written in another way", ["31.12.2025", "15.02.2026"], ["31.12.2025", "2026-02-15"], "2026-02-15"],
    ["a day that there is not", ["31.12.2025", "15.02.2026"], ["31.12.2025", "31.02.2026", "15.02.2026"], "31.02.2026"],
  ])("says so, with %s", async (_, first, then, value) => {
    const table = await fromLink(file(...first)), { tag } = (await held(table)).kinds;
    expect(tag).not.toBe("VARCHAR");
    for (let turn = 0; turn < 2; turn += 1) expect(await read(table, ...then)).toMatchObject({ tag: "VARCHAR", asText: dates(value) });
    // The next right file makes it dates again.
    expect(await read(table, ...first)).toMatchObject({ tag, asText: [] });
  });

  it("says that nothing tells which number is the day", async () => {
    const table = await fromLink(file("31.12.2025"));
    expect(await read(table, "03/04/26", "05/06/26")).toMatchObject({ tag: "VARCHAR", asText: dates(null) });
  });

  it("says nothing of a column that has no value this time, nor of one that was text from the start", async () => {
    const table = await fromLink(file("31.12.2025", "15.02.2026"));
    expect(await read(table, "", "")).toMatchObject({ asText: [] });
    const text = await fromLink(file("31.12.2025", "k. A."));
    expect(await read(text, "offen", "k. A.")).toMatchObject({ tag: "VARCHAR", asText: [] });
  });
});

it("reads a file again though the dataset's own is lost", async () => {
  const table = await fromLink(DEGREES), before = await held(table);
  await rm(fileOf(table));
  expect(await held(await refreshTable(scope(), table.name))).toEqual(before);
});

async function current(table: DataTable): Promise<DataTable> {
  const { getTableByName } = await import("@/lib/metadata/tables");
  await inspectGeometry(scope(), table.name);
  return getTableByName(table.name)!;
}
