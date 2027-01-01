import { mkdtempSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withConnection } from "@/lib/duckdb";
import { geometryRevision } from "@/lib/geometry/read";
import { setGeometry } from "@/lib/geometry/service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { getTableByName, type TableFormat } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { buildGpkg } from "../../../test-support/gpkg";
import { requireCsvContent } from "./csv-content";
import { whyUnreadable } from "./engine-words";
import { ingestSource } from "./gdal-formats";
import { refreshTable } from "./refresh";
import { importFromUrl } from "./remote";
import { lit } from "./sql";

let dir: string, remote: string | Buffer;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => ({ statusCode: 200, headers: {}, body: Readable.from([remote]) })) }));
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "engine-words-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

const refused = (format: string, why: string) => ({ code: "malformed_file", status: 422, message: `The file could not be read as ${format}: ${why}` });
/** A CSV whose first 30,000 rows are whole numbers, and what stands under them. */
const csv = (last: string | Buffer, row = (i: number) => `${i},${i}`) => Buffer.concat([Buffer.from(`id,n\n${Array.from({ length: 30_000 }, (_, i) => row(i)).join("\n")}\n`), Buffer.from(last)]);
async function parquet(change: (file: Buffer) => Buffer): Promise<Buffer> {
  const file = path.join(dir, "made.parquet");
  await withConnection((conn) => conn.run(`COPY (SELECT i, 'v' || i AS s, i AS n FROM range(5000) t(i)) TO ${lit(file)} (FORMAT PARQUET)`));
  return change(await readFile(file));
}
/** A GeoParquet with one geometry, a point or a curve. */
async function geoparquet(more: object, version = "1.0.0", wkb = "ST_AsWKB(ST_Point(1, 2))::BLOB"): Promise<Buffer> {
  const file = path.join(dir, "made.parquet"), geo = { version, primary_column: "geometry", columns: { geometry: { encoding: "WKB", geometry_types: [], ...more } } };
  await withConnection((conn) => conn.run(`COPY (SELECT ${wkb} AS geometry) TO ${lit(file)} (FORMAT PARQUET, KV_METADATA {geo: ${lit(JSON.stringify(geo))}})`));
  return readFile(file);
}
/** A GeoPackage with one point, changed. A curve is a geometry the engine does not read. */
async function geopackage(change: (db: Database.Database, curve: Buffer) => void): Promise<Buffer> {
  const file = path.join(dir, "made.gpkg"), curve = Buffer.alloc(65);
  rmSync(file, { force: true });
  buildGpkg(file, [{ name: "roads", kind: "points", rows: [[1, 2, "a"]] }]);
  curve.write("GP"); curve[3] = 1; curve.writeInt32LE(4326, 4); curve[8] = 1; curve.writeUInt32LE(8, 9); curve.writeUInt32LE(3, 13);
  [0, 0, 1, 1, 2, 0].forEach((v, i) => curve.writeDoubleLE(v, 17 + 8 * i));
  const db = new Database(file); change(db, curve); db.close();
  return readFile(file);
}

const ONE = "its coordinate system or its geometry is written in a way Dezfil does not read: save it as GeoParquet 1.0 or later";
describe("a file the engine cannot read is refused with what helps a person", () => {
  it.each<[string, () => Buffer | string | Promise<Buffer>, string]>([
    ["numbers.csv", () => csv("30001,abc\n"), 'csv: line 30,002 has column "n" with "abc", where the rows before have a whole number'],
    ["dates.csv", () => csv("30001,soon\n", (i) => `${i},2026-01-01`), 'csv: line 30,002 has column "n" with "soon", where the rows before have a date'],
    ["long value.csv", () => csv(`30001,${"x".repeat(3000)}\n`), `csv: line 30,002 has column "n" with "${"x".repeat(60)}…", where the rows before have a whole number`],
    ["more.csv", () => csv("1,2,3,4\n"), "csv: line 30,002 has more than the 2 columns of the rows before"],
    ["fewer.csv", () => csv("1\n"), "csv: line 30,002 has 1 of the 2 columns of the rows before"],
    ["quotes.csv", () => csv('1,"he said "hi" there"\n', (i) => `${i},"x"`), "csv: line 30,002 has a quote that is opened and not closed, or stands inside a quoted value"],
    ["latin.csv", () => csv(Buffer.from("M\xfcnchen,1\n", "latin1"), (i) => `x,${i}`), "csv: line 30,002 has text that is not UTF-8: save the file in that encoding"],
    ["wide.csv", () => `a,b\n1,${"x".repeat(3_000_000)}\n`, "csv: line 1 has more than the 2,000,000 bytes a line may have"],
    ["noise.csv", () => Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256)), "csv: its rows and columns could not be made out: it is no CSV, or not in UTF-8"],
    ["empty.csv", () => " \n", "csv: The CSV contains no header or data."],
    ["text.parquet", () => "this is no parquet file at all", "geoparquet: it is no Parquet file, or it is damaged"],
    ["cut.parquet", () => parquet((file) => file.subarray(0, file.length - 100)), "geoparquet: it is no Parquet file, or it is damaged"],
    ["footer.parquet", () => parquet((file) => file.fill(0xff, file.length - 300, file.length - 100)), "geoparquet: it is no Parquet file, or it is damaged"],
    ["early.parquet", () => geoparquet({ crs: 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]', geometry_types: undefined, geometry_type: "Point" }, "0.2.0"), `geoparquet: ${ONE}`],
    ["arrow.parquet", () => geoparquet({ encoding: "geoarrow.point" }), `geoparquet: ${ONE}`],
    ["curve.parquet", () => geoparquet({}, "1.0.0", "unhex('010800000003000000000000000000000000000000000000000000f03f000000000000f03f00000000000000400000000000000000')"), "geoparquet: it has a geometry of a kind Dezfil does not read, such as a curve"],
    ["projection.parquet", async () => {
      const file = path.join(dir, "made.parquet");
      await withConnection((conn) => conn.run(`COPY (SELECT ST_Point(500000, 5700000)::GEOMETRY('EPSG:25832') AS geom) TO ${lit(file)} (FORMAT PARQUET)`));
      return Buffer.from((await readFile(file)).toString("latin1").replaceAll("25832", "99999").replace('"Cartesian"', '"Cartesiam"'), "latin1");
    }, "geoparquet: its projection is not one Dezfil knows"],
    ["names.geojson", () => JSON.stringify({ type: "Feature", geometry: null, properties: { name: 1, Name: 2 } }), 'geojson: it has the column name "Name" twice, and capital letters make no difference: rename one'],
    ["numbers.geojson", () => JSON.stringify({ type: "Feature", geometry: null, properties: { ogc_fid: 1, OGC_FID: 2 } }), 'geojson: it has the column name "OGC_FID" twice, and capital letters make no difference: rename one'],
    ["geom.geojson", () => JSON.stringify({ type: "Feature", geometry: null, properties: { geom: 1 } }), 'geojson: it has a column named "geom", a name Dezfil gives to one of its own: rename the column'],
    ["curve.gpkg", () => geopackage((db, curve) => db.prepare("UPDATE roads SET geom = ?").run(curve)), "geopackage: it has a geometry of a kind Dezfil does not read, such as a curve"],
  ])("%s", async (name, content, sentence) => {
    const file = path.join(dir, name);
    await writeFile(file, await content());
    await expect(ingestSource(testAccountScope(), file, name)).rejects.toMatchObject({ code: "malformed_file", status: 422, message: `The file could not be read as ${sentence}` });
  });
});

it("a web page saved under the name of a CSV is refused as one", async () => {
  const file = path.join(dir, "liste.csv");
  await writeFile(file, '<html>\n<head><title>Liste, neu</title></head>\n<body></body>\n</html>');
  await expect(ingestSource(testAccountScope(), file, "liste.csv")).rejects.toMatchObject(refused("csv", "it is a web page, with no rows and columns"));
});

it("a CSV that cannot be opened is refused in such words too", async () => {
  await expect(requireCsvContent(dir)).rejects.toMatchObject(refused("csv", "its rows and columns could not be made out: it is no CSV, or not in UTF-8"));
});

it("a CSV of one column has one column", () => {
  const found = (expected: number, there: number) => whyUnreadable("csv", new Error(`Invalid Input Error: CSV Error on Line: 7\nOriginal Line: a\nExpected Number of Columns: ${expected} Found: ${there}\n`));
  expect(found(1, 2)).toBe("line 7 has more than the 1 column of the rows before");
  expect(found(2, 3)).toBe("line 7 has more than the 2 columns of the rows before");
});

it("nothing of the engine's message is passed on that is not picked out", () => {
  for (const format of ["csv", "geoparquet", "geojson", "shapefile", "geopackage", "kml"] as TableFormat[]) {
    for (const message of ["IO Error: Could not open /data/tmp/x.csv", "Invalid Input Error: CSV Error on Line: 7\nOriginal Line: a\nNew words\n  file = /data/tmp/x.csv\n", "Internal Error: /data/tmp/x"]) {
      expect(whyUnreadable(format, new Error(message))).not.toMatch(/\/data|Error|New words/);
    }
    expect(whyUnreadable(format, new Error("Out of Memory Error: failed to allocate data of size 1.0 MiB (28.1 MiB/28.6 MiB used)"))).toBe("the server has too little memory for it");
  }
});

it("a Parquet file and a GeoPackage whose geometry was set by hand are refused in the same words at a refresh, and the datasets stay", async () => {
  // Its system is not in it, so that one can be set by hand.
  const unnamed = "UPDATE gpkg_contents SET srs_id = 77; UPDATE gpkg_geometry_columns SET srs_id = 77";
  const cases: [string, string, Buffer, Buffer, string][] = [
    ["places.parquet", "geoparquet", await parquet((file) => file), await parquet((file) => file.subarray(0, file.length - 100)), "it is no Parquet file, or it is damaged"],
    ["roads.gpkg", "geopackage", await geopackage((db) => db.exec(unnamed)), await geopackage((db, curve) => { db.exec(unnamed); db.prepare("UPDATE roads SET geom = ?").run(curve); }), "it has a geometry of a kind Dezfil does not read, such as a curve"],
  ];
  for (const [name, format, good, bad, why] of cases) {
    remote = good;
    const [table] = (await importFromUrl(testAccountScope(), `https://fixture.test/${name}`)).tables;
    await setGeometry(testAccountScope(), table.name, geometryRevision(table), format === "geoparquet" ? { format: "pair", columns: ["i", "n"], epsg: 3857 } : { format: "wkb", columns: ["geom"], epsg: 3857 });
    const before = getTableByName(table.name);
    remote = bad;
    await expect(refreshTable(testAccountScope(), table.name)).rejects.toMatchObject(refused(format, why));
    expect(getTableByName(table.name)).toEqual(before);
  }
});

it("a CSV whose geometry was set by hand is refused in the same words at a refresh, and the dataset stays", async () => {
  remote = csv("30001,52\n", (i) => `${i % 90},${i % 90}`);
  const [table] = (await importFromUrl(testAccountScope(), "https://fixture.test/places.csv")).tables;
  const why = refused("csv", 'line 30,002 has column "n" with "abc", where the rows before have a whole number');
  const good = remote, bad = csv("30001,abc\n", (i) => `${i % 90},${i % 90}`);
  remote = bad;
  await expect(refreshTable(testAccountScope(), table.name)).rejects.toMatchObject(why);
  remote = good;
  await setGeometry(testAccountScope(), table.name, geometryRevision(table), { format: "pair", columns: ["id", "n"], epsg: 4326 });
  const before = getTableByName(table.name);
  remote = bad;
  await expect(refreshTable(testAccountScope(), table.name)).rejects.toMatchObject(why);
  expect(getTableByName(table.name)).toEqual(before);
});
