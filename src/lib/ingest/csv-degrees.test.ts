import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import type { DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { forgetCsvRecord } from "@/lib/test-support/csv-record";
import { cleanupGeometryTest, setupGeometryTest } from "@/lib/test-support/geometry";
import { ingestFile } from "./ingest";
import { importFromUrl } from "./remote";
import { refreshTable } from "./refresh";
import { ident, lit } from "./sql";

/**
 * `13,401` alone can be 13.401 or 13401. Under the name of a longitude it can
 * only be the first: there are no 13401 degrees. What each file has to become
 * was written down before the rule was.
 */

let remote: string, dir: string;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => {
  const { Readable } = await import("node:stream");
  return { statusCode: 200, headers: { "content-type": "text/csv" }, body: Readable.from([remote]) };
}) }));
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

const scope = () => testAccountScope();
const fileOf = (table: DataTable) => path.join(dataDir(), table.file);
async function imported(text: string): Promise<DataTable> {
  const file = path.join(dir, "orte.csv");
  await writeFile(file, text);
  return ingestFile(scope(), file, "orte.csv");
}
/** Each column's kind and values, a place as text. */
async function held(table: DataTable): Promise<Record<string, [string, ...unknown[]]>> {
  const from = `read_parquet(${lit(fileOf(table))})`;
  return withConnection(async (conn) => {
    const columns = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects().map((c) => [String(c.column_name), String(c.column_type).replace(/\(.*/, "")]);
    const values = columns.map(([name, kind]) => kind === "GEOMETRY" ? `ST_AsText(${ident(name)})` : kind === "DOUBLE" ? ident(name) : `CAST(${ident(name)} AS VARCHAR)`);
    const rows = (await conn.runAndReadAll(`SELECT ${values.join(", ")} FROM ${from}`)).getRowsJson();
    return Object.fromEntries(columns.map(([name, kind], i) => [name, [kind, ...rows.map((row) => row[i])]]));
  });
}

const GERMAN = "Name;Längengrad;Breitengrad;Preis\nEins;13,401;52,512;1,50\nZwei;13,452;52,501;2,75\nDrei;13,380;52,490;1.234,50\n";
const PLACES = ["POINT (13.401 52.512)", "POINT (13.452 52.501)", "POINT (13.38 52.49)"];

it("puts a file on the map whose degrees all have three decimals", async () => {
  const table = await imported(GERMAN);
  expect(table).toMatchObject({ rowCount: 3, geometryType: "POINT", geometryRecord: { format: "pair", columns: ["Längengrad", "Breitengrad"], signal: "name", unreadableCount: 0 } });
  expect(await held(table)).toEqual({
    Name: ["VARCHAR", "Eins", "Zwei", "Drei"], Längengrad: ["DOUBLE", 13.401, 13.452, 13.38], Breitengrad: ["DOUBLE", 52.512, 52.501, 52.49],
    Preis: ["DOUBLE", 1.5, 2.75, 1234.5], [table.geometryColumn!]: ["GEOMETRY", ...PLACES],
  });
});

it("puts a file on the map with three decimals in one column and five in the other", async () => {
  const table = await imported("ort;lon;lat\nZoo;13,401;52,51234\nMitte;13,452;52,50123\n");
  expect(table.geometryType).toBe("POINT");
  expect(await held(table)).toMatchObject({ lon: ["DOUBLE", 13.401, 13.452], lat: ["DOUBLE", 52.51234, 52.50123] });
});

describe("a column of a file separated by semicolons", () => {
  it.each<[string, string, string[], unknown[]]>([
    ["longitudes", "Längengrad", ["13,401", "-13,452"], ["DOUBLE", 13.401, -13.452]],
    ["longitudes up to the last", "longitude", ["180,000", "-179,999"], ["DOUBLE", 180, -179.999]],
    ["latitudes", "Latitude", ["52,512", "90,000"], ["DOUBLE", 52.512, 90]],
    ["values that can be 0.12 and 120, beside one that cannot", "Längengrad", ["0,120", "13,401"], ["DOUBLE", 0.12, 13.401]],
    ["whole numbers beside them", "Längengrad", ["13", "13,401"], ["DOUBLE", 13, 13.401]],
    ["cells of spaces and none beside them", "Längengrad", ["13,401", "  ", ""], ["DOUBLE", 13.401, null, null]],
    // Not degrees, or not all of them.
    ["one longitude too large", "Längengrad", ["13,401", "181,000"], ["VARCHAR", "13,401", "181,000"]],
    ["one latitude too large", "Breitengrad", ["52,512", "91,000"], ["VARCHAR", "52,512", "91,000"]],
    ["one word", "Längengrad", ["13,401", "k. A."], ["VARCHAR", "13,401", "k. A."]],
    ["a point beside a comma", "Längengrad", ["13,401", "13.452"], ["VARCHAR", "13,401", "13.452"]],
    ["a degree with a point beside one with a comma", "Längengrad", ["13,4", "13.452"], ["VARCHAR", "13,4", "13.452"]],
    ["whole numbers alone", "Längengrad", ["13", "120"], ["BIGINT", "13", "120"]],
    // Names that can mean something else.
    ["any other name", "Einwohner", ["13,401", "52,512"], ["VARCHAR", "13,401", "52,512"]],
    ["a name for metres on a grid too", "x", ["13,401", "52,512"], ["VARCHAR", "13,401", "52,512"]],
    ["a short name that stands alone", "long", ["13,401", "52,512"], ["VARCHAR", "13,401", "52,512"]],
  ])("with %s", async (_, name, cells, expected) => {
    const table = await imported(["ort;zahl", ...cells.map((cell, i) => `z${i};${cell}`)].join("\n").replace("zahl", name) + "\n");
    expect((await held(table))[name]).toEqual(expected);
  });

  it("with a short name that has its partner", async () => {
    expect(await held(await imported("ort;start_lng;start_lat;x;y\nZoo;13,401;52,512;13,401;52,512\n")))
      .toMatchObject({ start_lng: ["DOUBLE", 13.401], start_lat: ["DOUBLE", 52.512], x: ["VARCHAR", "13,401"], y: ["VARCHAR", "52,512"] });
  });
});

it("leaves a file as it is whose columns are separated by commas", async () => {
  expect(await held(await imported('Name,Längengrad,Breitengrad\nEins,"13,401","52,512"\n')))
    .toEqual({ Name: ["VARCHAR", "Eins"], Längengrad: ["VARCHAR", "13,401"], Breitengrad: ["VARCHAR", "52,512"] });
});

describe("refreshed from the file it came from", () => {
  const fromLink = async () => { remote = GERMAN; return (await importFromUrl(scope(), "https://fixture.test/daten.csv")).tables[0]; };

  it("the dataset changes nothing", async () => {
    const table = await fromLink(), before = await held(table);
    expect(before.Längengrad[0]).toBe("DOUBLE");
    expect(await held(await refreshTable(scope(), table.name))).toEqual(before);
  });

  it("a dataset that has such degrees as texts keeps them", async () => {
    const table = await fromLink(), file = fileOf(table);
    // As it was imported before degrees were read so.
    const csv = path.join(dir, "daten.csv");
    await writeFile(csv, GERMAN);
    await withConnection((conn) => conn.run(`COPY (SELECT Name, Längengrad, Breitengrad, CAST(replace(replace(Preis, '.', ''), ',', '.') AS DOUBLE) AS Preis
      FROM read_csv(${lit(csv)}, delim = ';', header = true)) TO ${lit(`${file}.earlier`)} (FORMAT PARQUET)`));
    await rm(file); await rename(`${file}.earlier`, file);
    forgetCsvRecord(table);
    const before = await held(table);
    expect(before).toMatchObject({ Längengrad: ["VARCHAR", "13,401", "13,452", "13,380"], Preis: ["DOUBLE", 1.5, 2.75, 1234.5] });
    expect(await held(await refreshTable(scope(), table.name))).toEqual(before);
  });
});
