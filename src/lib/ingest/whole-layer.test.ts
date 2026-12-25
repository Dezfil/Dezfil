import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withConnection } from "@/lib/duckdb";
import { geometryRevision } from "@/lib/geometry/read";
import { setGeometry } from "@/lib/geometry/service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { getTableByName, listTables } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { buildGpkg } from "../../../test-support/gpkg";
import { buildZip } from "../../../test-support/zip";
import { ingestSource } from "./gdal-formats";
import { refreshTable } from "./refresh";
import { importFromUrl } from "./remote";
import { lit } from "./sql";

let dir: string, remote: Buffer;
const asked = vi.hoisted(() => [] as string[]);
vi.mock("./file-reader", async (original) => {
  const real = await original<typeof import("./file-reader")>();
  return { ...real, geopackageAnswer: (file: string, question: string) => { asked.push(question); return real.geopackageAnswer(file, question); } };
});
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => ({ statusCode: 200, headers: {}, body: Readable.from([remote]) })) }));
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "whole-layer-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

const ROWS = 3000;
/** A GeoPackage of 3,000 harbours, then changed as SQLite lets anybody. Its
 * writer keeps no count of rows; `count` adds the table that does. */
function gpkg(change: (db: Database.Database) => void = () => {}): Buffer {
  const file = path.join(dir, "made.gpkg");
  rmSync(file, { force: true });
  buildGpkg(file, [{ name: "harbours", kind: "points", rows: Array.from({ length: ROWS }, (_, i) => [i % 180, 1, `harbour ${i}`]) }]);
  const db = new Database(file);
  try { change(db); } finally { db.close(); }
  return readFileSync(file);
}
const count = (n: number | null, layer = "harbours") => (db: Database.Database) => {
  db.exec("CREATE TABLE IF NOT EXISTS gpkg_ogr_contents (table_name TEXT NOT NULL PRIMARY KEY, feature_count INTEGER DEFAULT NULL)");
  db.prepare("INSERT INTO gpkg_ogr_contents VALUES (?, ?)").run(layer, n);
};
const view = (db: Database.Database) => db.exec(`CREATE VIEW even AS SELECT fid, geom, name FROM harbours WHERE fid % 2 = 0;
  INSERT INTO gpkg_contents (table_name, data_type, identifier, srs_id) VALUES ('even', 'features', 'even', 4326);
  INSERT INTO gpkg_geometry_columns VALUES ('even', 'geom', 'POINT', 4326, 0, 0)`);
const hurt = (file: Buffer, share: number, bytes = 5000) => Buffer.from(file).fill(0xff, Math.floor(file.length * share), Math.floor(file.length * share) + bytes);
async function upload(name: string, content: Buffer, as = name) {
  const file = path.join(dir, as);
  writeFileSync(file, content);
  return (await ingestSource(testAccountScope(), file, name)).tables.map((table) => table.rowCount);
}
const damaged = (format: string, layer: string) => ({ code: "malformed_file", status: 422, message: `The file could not be read as ${format}: it is damaged: rows of "${layer}" are missing` });

describe("a GeoPackage", () => {
  it.each<[string, number, (db: Database.Database) => void]>([
    ["no count of its rows", ROWS, () => {}],
    ["the right count", ROWS, count(ROWS)],
    ["an empty count", ROWS, count(null)],
    ["a count from before rows were added", ROWS, count(ROWS - 500)],
    ["a count from before rows were deleted", 2000, (db) => { count(ROWS)(db); db.exec("DELETE FROM harbours WHERE fid > 2000"); }],
    ["a count that fits the numbers of the rows left", ROWS - 3, (db) => { count(ROWS)(db); db.exec("DELETE FROM harbours WHERE fid IN (3, 4, 9)"); }],
    ["no row left", 0, (db) => { count(ROWS)(db); db.exec("DELETE FROM harbours"); }],
    ["the count under the name in capitals", ROWS, count(7, "HARBOURS")],
    ["its journal in WAL mode and a stale count", ROWS, (db) => { count(7)(db); db.pragma("journal_mode = WAL"); }],
  ])("that is whole is imported with %s", async (_what, rows, change) => {
    expect(await upload("places.gpkg", gpkg(change))).toEqual([rows]);
    expect((await readdir(dir)).filter((name) => name.startsWith("places"))).toEqual(["places.gpkg"]);
  });

  it("that is whole is imported with a view, whatever the file says of the view's rows", async () => {
    expect(await upload("places.gpkg", gpkg(view))).toEqual([ROWS, ROWS / 2]);
    expect(await upload("places.gpkg", gpkg((db) => { view(db); count(7, "even")(db); }))).toEqual([ROWS, ROWS / 2]);
  });

  it.each([0.2, 0.4, 0.6, 0.8])("that is damaged at %s of its length is refused, with and without a count", async (share) => {
    for (const change of [() => {}, count(ROWS), count(7)]) {
      await expect(upload("places.gpkg", hurt(gpkg(change), share))).rejects.toMatchObject(damaged("geopackage", "harbours"));
    }
    await expect(upload("places.gpkg", hurt(gpkg(), share), "an upload")).rejects.toMatchObject(damaged("geopackage", "harbours"));
    expect([listTables(), await readdir(path.join(dir, "data", "tables"))]).toEqual([[], []]);
  });

  it("that is damaged under a view is refused where the view was counted", async () => {
    const file = gpkg((db) => { view(db); db.exec("DELETE FROM gpkg_contents WHERE table_name = 'harbours'; DELETE FROM gpkg_geometry_columns WHERE table_name = 'harbours'"); });
    expect(await upload("places.gpkg", file)).toEqual([ROWS / 2]);
    await expect(upload("places.gpkg", hurt(file, 0.5))).rejects.toMatchObject(damaged("geopackage", "even"));
  });

  /** Bytes no reader takes for a shape, in the rows with these ids. */
  const unread = (...fids: number[]) => (db: Database.Database) => { for (const fid of fids) db.prepare("UPDATE harbours SET geom = substr(geom, 1, 20) WHERE fid = ?").run(fid); };
  const lost = (what: string) => ({ code: "malformed_file", status: 422, message: `The file could not be read as geopackage: ${what}` });

  it("with a geometry that cannot be read is refused, and says how many and where", async () => {
    await expect(upload("places.gpkg", gpkg(unread(2)))).rejects.toMatchObject(lost('1 geometry of "harbours" cannot be read, the first in row 2'));
    // Rows without a geometry are none of them, and neither count nor hide one.
    const mixed = gpkg((db) => { count(ROWS)(db); unread(1204, 2000, 2999)(db); db.exec("UPDATE harbours SET geom = NULL WHERE fid IN (7, 1500); DELETE FROM harbours WHERE fid = 9"); });
    await expect(upload("places.gpkg", mixed)).rejects.toMatchObject(lost('3 geometries of "harbours" cannot be read, the first in row 1,204'));
    const far = gpkg((db) => { db.exec("UPDATE harbours SET fid = fid + 5000000000 WHERE fid > 1000"); unread(5000001204, 5000002000)(db); });
    await expect(upload("places.gpkg", far)).rejects.toMatchObject(lost('2 geometries of "harbours" cannot be read, the first in row 5,000,001,204'));
    // A table that keeps no numbers of its own.
    const plain = gpkg((db) => { unread(2)(db); db.exec("CREATE TABLE kept (fid INTEGER PRIMARY KEY, geom POINT, name TEXT) WITHOUT ROWID; INSERT INTO kept SELECT fid, geom, name FROM harbours; DROP TABLE harbours; ALTER TABLE kept RENAME TO harbours"); });
    await expect(upload("places.gpkg", plain)).rejects.toMatchObject(lost('1 geometry of "harbours" cannot be read'));
    expect([listTables(), await readdir(path.join(dir, "data", "tables"))]).toEqual([[], []]);
  });

  it("is imported with rows that have no geometry", async () => {
    expect(await upload("places.gpkg", gpkg((db) => db.exec("UPDATE harbours SET geom = NULL WHERE fid % 3 = 0")))).toEqual([ROWS]);
  });

  it("that came damaged leaves the dataset as it was at a refresh", async () => {
    remote = gpkg();
    const [table] = (await importFromUrl(testAccountScope(), "https://fixture.test/places.gpkg")).tables;
    remote = hurt(gpkg(), 0.5);
    await expect(refreshTable(testAccountScope(), table.name)).rejects.toMatchObject(damaged("geopackage", "harbours"));
    remote = gpkg(unread(5));
    await expect(refreshTable(testAccountScope(), table.name)).rejects.toMatchObject(lost('1 geometry of "harbours" cannot be read, the first in row 5'));
    expect(getTableByName(table.name)).toEqual(table);
    expect(await readdir(path.join(dir, "data", "tables"))).toEqual([path.basename(table.file)]);
  });
});

it("a GeoPackage is asked for its own table, one row past those that came, and never for a view or without need", async () => {
  const about = () => asked.splice(0).filter((question) => !/sqlite_master|gpkg_ogr_contents/.test(question));
  about();
  await upload("places.gpkg", gpkg((db) => { view(db); count(ROWS)(db); }));
  expect(asked.splice(0)).toEqual([]);
  // The view has rows without a geometry, as its table has, and a wrong count.
  await upload("places.gpkg", gpkg((db) => { view(db); count(7, "even")(db); count(7)(db); db.exec("UPDATE harbours SET geom = NULL WHERE fid = 4"); }));
  expect(about()).toEqual([`SELECT count(*) AS n, count(shape) AS shapes FROM (SELECT "geom" AS shape FROM "harbours" NOT INDEXED LIMIT ${ROWS + 1})`]);
});

it("a GeoPackage whose geometry was set by hand is held to the same at a refresh", async () => {
  const unplaced = (db: Database.Database) => db.exec("UPDATE gpkg_geometry_columns SET srs_id = 77; UPDATE gpkg_contents SET srs_id = 77");
  remote = gpkg(unplaced);
  const [table] = (await importFromUrl(testAccountScope(), "https://fixture.test/places.gpkg")).tables;
  await setGeometry(testAccountScope(), table.name, geometryRevision(table), { format: "wkb", columns: ["geom"], epsg: 4326 });
  expect(await refreshTable(testAccountScope(), table.name)).toMatchObject({ rowCount: ROWS });
  const before = getTableByName(table.name);
  remote = gpkg((db) => { unplaced(db); db.exec("UPDATE harbours SET geom = substr(geom, 1, 20) WHERE fid = 5"); });
  await expect(refreshTable(testAccountScope(), table.name)).rejects.toMatchObject({ code: "malformed_file", message: expect.stringContaining('1 geometry of "harbours" cannot be read, the first in row 5') });
  expect(getTableByName(table.name)).toEqual(before);
});

describe("a Shapefile", () => {
  type Parts = Record<"shp" | "shx" | "dbf", Buffer>;
  let whole: Parts;
  beforeEach(async () => {
    const folder = path.join(dir, "made");
    mkdirSync(folder);
    await withConnection((conn) => conn.run(`COPY (SELECT 'road ' || i AS name, ST_Point(i % 180, 1) AS geom FROM range(${ROWS}) t(i)) TO ${lit(path.join(folder, "roads.shp"))} WITH (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
    whole = Object.fromEntries(["shp", "shx", "dbf"].map((part) => [part, readFileSync(path.join(folder, `roads.${part}`))])) as Parts;
  });
  const zipped = (parts: Partial<Parts>) => buildZip(Object.entries(parts).map(([part, data]) => ({ name: `roads.${part}`, data })));
  const half = (part: Buffer) => part.subarray(0, Math.floor(part.length / 2));
  const deleted = (dbf: Buffer) => { const next = Buffer.from(dbf); next[dbf.readUInt16LE(8) + 5 * dbf.readUInt16LE(10)] = 0x2a; return next; };

  it("that is whole is imported, also without its attributes, with a row marked deleted and with bytes after its end", async () => {
    expect(await upload("roads.zip", zipped(whole))).toEqual([ROWS]);
    expect(await upload("roads.zip", zipped({ shp: whole.shp, shx: whole.shx }))).toEqual([ROWS]);
    expect(await upload("roads.zip", zipped({ ...whole, dbf: deleted(whole.dbf) }))).toEqual([ROWS - 1]);
    expect(await upload("roads.zip", zipped({ ...whole, shp: Buffer.concat([whole.shp, Buffer.alloc(40)]) }))).toEqual([ROWS]);
  });

  /** The first rows of a table, with what stands behind them or without it. */
  const first = (rows: number, dbf: Buffer, behind = false) => {
    const next = Buffer.from(behind ? dbf : dbf.subarray(0, dbf.readUInt16LE(8) + rows * dbf.readUInt16LE(10)));
    next.writeUInt32LE(rows, 4);
    return next;
  };
  /** The index of the first shapes alone. */
  const shapes = (n: number, shx: Buffer) => { const next = Buffer.from(shx.subarray(0, 100 + 8 * n)); next.writeUInt32BE(next.length / 2, 24); return next; };
  async function rowsOf(parts: Partial<Parts>) {
    const file = path.join(dir, "roads.zip");
    writeFileSync(file, zipped(parts));
    const { tables: [table], skipped } = await ingestSource(testAccountScope(), file, "roads.zip");
    const rows = await withConnection(async (conn) => (await conn.runAndReadAll(`SELECT OGC_FID::INTEGER, name, ST_AsText(geom) FROM read_parquet(${lit(path.join(dir, "data", table.file))}) ORDER BY 1`)).getRowsJson());
    return { count: table.rowCount, rows, skipped };
  }
  const road = (i: number, given: { name?: boolean; geom?: boolean }) => [i, given.name === false ? null : `road ${i}`, given.geom === false ? null : `POINT (${i % 180} 1)`];
  const each = (given: (i: number) => { name?: boolean; geom?: boolean }) => Array.from({ length: ROWS }, (_, i) => road(i, given(i)));

  it.each([["10 rows", 10, false], ["no rows", 0, false], ["10 rows by its head, with others behind them", 10, true]])("whose table has %s keeps every shape, and tells which came without attributes", async (_what, n, behind) => {
    expect(await rowsOf({ ...whole, dbf: first(n, whole.dbf, behind) })).toEqual({
      count: ROWS, rows: each((i) => ({ name: i < n })),
      skipped: [{ layer: "roads.dbf", reason: `it has ${n} rows for 3,000 shapes: ${(ROWS - n).toLocaleString("en-US")} shapes came without attributes`, imported: true }],
    });
  });

  it("whose table has more rows than there are shapes keeps every row, and tells which came without a geometry", async () => {
    expect(await rowsOf({ ...whole, shx: shapes(ROWS - 1, whole.shx) })).toEqual({
      count: ROWS, rows: each((i) => ({ geom: i < ROWS - 1 })), skipped: [{ layer: "roads.shp", reason: "it has 2,999 shapes for 3,000 rows: 1 row came without a geometry", imported: true }],
    });
    expect((await rowsOf({ ...whole, shx: shapes(10, whole.shx) })).rows).toEqual(each((i) => ({ geom: i < 10 })));
  });

  it("whose table is short leaves out the rows that are marked deleted, and those alone", async () => {
    const { count, rows } = await rowsOf({ ...whole, dbf: deleted(first(10, whole.dbf)) });
    expect(count).toBe(ROWS - 1);
    expect(rows).toEqual(each((i) => ({ name: i < 10 })).filter((_, i) => i !== 5));
  });

  it("whose table would grow past what an upload may unpack to is refused, and so are several that do it together", async () => {
    vi.stubEnv("DEZFIL_UPLOAD_MAX_MB", "1");
    const wide = (size: number) => { const table = Buffer.alloc(65 + 10 * size, " "); whole.dbf.copy(table, 0, 0, 65); table.writeUInt16LE(size, 10); table.writeUInt32LE(10, 4); return table; };
    const refused = { code: "malformed_file", message: "The file could not be read as shapefile: its table has 10 rows for 3,000 shapes: correct it, or take the .dbf file out of the zip" };
    await expect(upload("roads.zip", zipped({ ...whole, dbf: wide(400) }))).rejects.toMatchObject(refused);
    expect(await upload("roads.zip", zipped({ ...whole, dbf: wide(200) }))).toEqual([ROWS]);
    const two = ["a", "b"].flatMap((name) => Object.entries({ ...whole, dbf: wide(200) }).map(([part, data]) => ({ name: `${name}.${part}`, data })));
    await expect(upload("roads.zip", buildZip(two))).rejects.toMatchObject(refused);
    expect(await readdir(path.join(dir, "data", "tmp")).catch(() => [])).toEqual([]);
  });

  it("whose table came short keeps every shape at a refresh", async () => {
    remote = zipped(whole);
    const [table] = (await importFromUrl(testAccountScope(), "https://fixture.test/roads.zip")).tables;
    remote = zipped({ ...whole, dbf: first(10, whole.dbf) });
    expect(await refreshTable(testAccountScope(), table.name)).toMatchObject({ rowCount: ROWS });
  });

  it("whose shapes or attributes are cut off is refused", async () => {
    for (const parts of [{ ...whole, shp: half(whole.shp) }, { ...whole, dbf: half(whole.dbf) }]) {
      await expect(upload("roads.zip", zipped(parts))).rejects.toMatchObject(damaged("shapefile", "roads"));
    }
    expect(listTables()).toEqual([]);
  });
});

it("a KML that is cut off is refused", async () => {
  const mark = "<Placemark><Point><coordinates>1,2</coordinates></Point></Placemark>";
  const kml = Buffer.from(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Places</name>${mark.repeat(ROWS)}</Document></kml>`);
  expect(await upload("places.kml", kml)).toEqual([ROWS]);
  for (const share of [0.5, 0.9]) await expect(upload("places.kml", kml.subarray(0, Math.floor(kml.length * share)))).rejects.toMatchObject({ code: "malformed_file" });
});
