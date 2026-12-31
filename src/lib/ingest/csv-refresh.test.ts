import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import { geometryRevision } from "@/lib/geometry/read";
import { inspectGeometry, setGeometry } from "@/lib/geometry/service";
import type { DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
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
