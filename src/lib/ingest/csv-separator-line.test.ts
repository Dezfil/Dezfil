import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import type { DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { forgetCsvRecord } from "@/lib/test-support/csv-record";
import { cleanupGeometryTest, setupGeometryTest } from "@/lib/test-support/geometry";
import { ingestSource, toIngestResponse } from "./gdal-formats";
import { importFromUrl } from "./remote";
import { refreshTable } from "./refresh";
import { ident, lit } from "./sql";

/**
 * Excel writes `sep=;` as the first line of a CSV, and reads it: what follows
 * is separated so. The line is no name and no row.
 */

let remote: string, dir: string;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => {
  const { Readable } = await import("node:stream");
  return { statusCode: 200, headers: { "content-type": "text/csv" }, body: Readable.from([remote]) };
}) }));
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

const fileOf = (table: DataTable) => path.join(dataDir(), table.file);
/** The names, the kinds and the rows, but for a place that was made of them. */
const read = (from: string) => withConnection(async (conn) => {
  const columns = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects()
    .map((c) => ({ name: String(c.column_name), kind: String(c.column_type) })).filter(({ kind }) => !kind.startsWith("GEOMETRY"));
  const rows = (await conn.runAndReadAll(`SELECT ${columns.map(({ name }) => `CAST(${ident(name)} AS VARCHAR)`).join(", ")} FROM ${from}`)).getRowsJson();
  return { columns: columns.map(({ name, kind }) => `${name} ${kind}`), rows };
});
const held = (table: DataTable) => read(`read_parquet(${lit(fileOf(table))})`);
let count = 0;
async function written(text: string): Promise<string> {
  const file = path.join(dir, `file-${count++}.csv`);
  await writeFile(file, text);
  return file;
}
async function imported(text: string) {
  const table = toIngestResponse(await ingestSource(testAccountScope(), await written(text), "tabelle.csv")) as DataTable & { skipped?: unknown };
  return { skipped: table.skipped, table, ...await held(table) };
}

const GERMAN = "Name;Längengrad;Breitengrad;Preis\nEins;13,401;52,512;1,50\nZwei;13,452;52,501;2,75\nDrei;13,380;52,490;1.234,50\n";

describe("a first line that names the separator", () => {
  it("is left out, and nothing is said of it", async () => {
    const { skipped, table, columns, rows } = await imported(`sep=;\n${GERMAN}`);
    expect(skipped).toBeUndefined();
    expect(table).toMatchObject({ rowCount: 3, geometryType: "POINT" });
    expect({ columns, rows }).toEqual({ columns: ["Name VARCHAR", "Längengrad DOUBLE", "Breitengrad DOUBLE", "Preis DOUBLE"],
      rows: [["Eins", "13.401", "52.512", "1.5"], ["Zwei", "13.452", "52.501", "2.75"], ["Drei", "13.38", "52.49", "1234.5"]] });
  });

  it.each([
    ["a semicolon", "sep=;\nstadt;wert\nBerlin;1,5\nParis;2\n", "DOUBLE", ["1.5", "2.0"]],
    ["a semicolon, as on Windows and with a mark at the start", "\ufeffsep=;\r\nstadt;wert\r\nBerlin;1,5\r\nParis;2\r\n", "DOUBLE", ["1.5", "2.0"]],
    ["a tab", "sep=\t\nstadt\twert\nBerlin\t1,5\nParis\t2\n", "DOUBLE", ["1.5", "2.0"]],
    ["a bar", "sep=|\nstadt|wert\nBerlin|1,5\nParis|2\n", "DOUBLE", ["1.5", "2.0"]],
    ["a comma", "sep=,\nstadt,wert\nBerlin,1.5\nParis,2\n", "DOUBLE", ["1.5", "2.0"]],
    ["a sign that is rarely one", "sep=^\nstadt^wert\nBerlin^1.5\nParis^2\n", "DOUBLE", ["1.5", "2.0"]],
    ["a semicolon, above texts with commas", "sep=;\nstadt;wert\nBerlin;a,b\nParis;c,d\n", "VARCHAR", ["a,b", "c,d"]],
  ])("is believed for %s", async (_, text, kind, [one, two]) => {
    expect(await imported(text)).toMatchObject({ skipped: undefined, columns: ["stadt VARCHAR", `wert ${kind}`], rows: [["Berlin", one], ["Paris", two]] });
  });

  it("is believed for a single column", async () => {
    expect(await imported("sep=;\nstadt\nBerlin\nParis\n")).toMatchObject({ skipped: undefined, columns: ["stadt VARCHAR"], rows: [["Berlin"], ["Paris"]] });
  });
});

describe("any other first line", () => {
  it.each([
    ["a second name after it", "sep=;wert\n1;2\n3;4\n"],
    ["two separators", "sep=;;\n1;2;3\n4;5;6\n"],
    ["a letter", "sep=x\n1\n2\n"],
    ["a number", "sep=1\n1\n2\n"],
    ["quotes around it", '"sep=;"\n1\n2\n'],
    ["another word", "separator=;\n1;2\n3;4\n"],
    ["nothing after it", "sep=\n1\n2\n"],
    // Where the file cannot be read by it, it is no better than any other.
    ["rows of another number of columns below", "sep=;\nBericht 2024\na;b;c\n1;2;3\n4;5;6\n"],
  ])("is what the engine makes of it: %s", async (_, text) => {
    const { columns, rows } = await imported(text);
    const source = await written(text), artifact = `${source}.parquet`;
    await withConnection((conn) => conn.run(`COPY (SELECT * FROM read_csv(${lit(source)})) TO ${lit(artifact)} (FORMAT PARQUET)`));
    expect({ columns, rows }).toEqual(await read(`read_parquet(${lit(artifact)})`));
  });
});

describe("refreshed from the file it came from", () => {
  const TWO = "sep=;\nstadt;land\nBerlin;DE\nParis;FR\n";
  const fromLink = async (text: string) => { remote = text; return (await importFromUrl(testAccountScope(), "https://fixture.test/daten.csv")).tables[0]; };

  it("a dataset changes nothing", async () => {
    const table = await fromLink(TWO), before = await held(table);
    expect(before.columns).toEqual(["stadt VARCHAR", "land VARCHAR"]);
    expect(await held(await refreshTable(testAccountScope(), table.name))).toEqual(before);
  });

  it("a dataset that has the line as its names keeps them", async () => {
    const table = await fromLink(TWO), source = await written(TWO);
    await rm(fileOf(table));
    await withConnection((conn) => conn.run(`COPY (SELECT * FROM read_csv(${lit(source)})) TO ${lit(fileOf(table))} (FORMAT PARQUET)`));
    forgetCsvRecord(table);
    const before = await held(table);
    expect(before.columns).toEqual(["sep= VARCHAR", "column1 VARCHAR"]);
    expect(await held(await refreshTable(testAccountScope(), table.name))).toEqual(before);
  });
});
