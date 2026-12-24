import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGpkg } from "../../../test-support/gpkg";
import { buildZip } from "../../../test-support/zip";
import { withConnection } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { withTrustedOperation } from "@/lib/trusted-operation";
import { fileRelation } from "./file-reader";
import { ingestSource } from "./gdal-formats";
import { ident, lit } from "./sql";

/** One made-up file of each kind, with every kind of column and geometry it can
 * hold, and what is stored of it: the values, and not only their number. */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "reader-values-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

/** The types and the rows an import stores, times in UTC and geometries as
 * text. The engine is in another zone, so that a time it takes for its own is seen. */
async function stored(name: string, content: string | Buffer, as = name) {
  await withConnection((conn) => conn.run("SET GLOBAL TimeZone = 'Asia/Kolkata'"));
  await writeFile(path.join(dir, as), content);
  const [table] = (await ingestSource(testAccountScope(), path.join(dir, as), name)).tables;
  expect(await readdir(path.join(dir, "data", "tmp")).catch(() => [])).toEqual([]);
  return withConnection(async (conn) => {
    const from = `read_parquet(${lit(path.join(dir, "data", table.file))})`;
    const columns = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects().map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
    const shown = columns.map(({ name, type }) => `${type.startsWith("GEOMETRY") ? `ST_AsText(${ident(name)})` : type === "TIMESTAMP WITH TIME ZONE" ? `(${ident(name)} AT TIME ZONE 'UTC')::VARCHAR` : `${ident(name)}::VARCHAR`} AS ${ident(name)}`);
    return { types: Object.fromEntries(columns.map(({ name, type }) => [name, type])), rows: (await conn.runAndReadAll(`SELECT ${shown.join(", ")} FROM ${from}`)).getRowObjectsJson() };
  });
}

type Row = Record<string, unknown>;
const day = ["1850-01-01", "1969-12-31", "1970-01-01", "2026-12-24"];
const nothing = null;

describe("a GeoJSON file", () => {
  /** A column as it stands in the file, and as it is stored. */
  const columns: [name: string, type: string, written: unknown[], stored: unknown[]][] = [
    ["day", "DATE", day, day],
    [' Stand "<&>"', "DATE", ["1969/12/31", "0001/01/01", "9999/12/31", nothing], ["1969-12-31", "0001-01-01", "9999-12-31", nothing]],
    ["two digits", "DATE", ["50-01-02", "24-06-01", "99-12-31", nothing], ["1950-01-02", "2024-06-01", "1999-12-31", nothing]],
    ["one zone", "TIMESTAMP WITH TIME ZONE", ["1969-12-31T23:30:00+02:00", "2026-06-01T10:00:00.250+02:00", nothing, "1850-01-01T01:00:00+02:00"], ["1969-12-31 21:30:00", "2026-06-01 08:00:00.25", nothing, "1849-12-31 23:00:00"]],
    ["one zone, written short", "TIMESTAMP WITH TIME ZONE", ["2026-06-01T10:00+02:00", "2026-06-01 10:00:00 +02:00", "1969-12-31 23:30 +02:00", "1850-01-01T01:00+0200"], ["2026-06-01 08:00:00", "2026-06-01 08:00:00", "1969-12-31 21:30:00", "1849-12-31 23:00:00"]],
    ["zones", "TIMESTAMP WITH TIME ZONE", ["2026-01-01T10:00:00+01:00", "2026-06-01 10:00+0200", "1960-06-01T10:00:00Z", "2026-01-01T10:00:00-05:30"], ["2026-01-01 09:00:00", "2026-06-01 08:00:00", "1960-06-01 10:00:00", "2026-01-01 15:30:00"]],
    ["utc", "TIMESTAMP WITH TIME ZONE", ["1850-01-01T00:00:00Z", "1969-12-31T23:59:59.500Z", "2016-12-31T23:59:60Z", nothing], ["1850-01-01 00:00:00", "1969-12-31 23:59:59.5", "2017-01-01 00:00:00", nothing]],
    ["no zone", "TIMESTAMP", ["1960-06-01T10:00:00", "2026-06-01T10:00:00.250", "1960-06-01", nothing], ["1960-06-01 10:00:00", "2026-06-01 10:00:00.25", "1960-06-01 00:00:00", nothing]],
    ["time", "TIME", ["10:20:30", "00:00:00", "23:59:59", nothing], ["10:20:30", "00:00:00", "23:59:59", nothing]],
    ["not all dates", "VARCHAR", ["1850-01-01", "unknown", "1970-01-01", ""], ["1850-01-01", "unknown", "1970-01-01", ""]],
    ["whole", "INTEGER", [1, -2, 0, nothing], ["1", "-2", "0", nothing]],
    ["wide", "BIGINT", [9007199254740991, -1, 0, nothing], ["9007199254740991", "-1", "0", nothing]],
    ["real", "DOUBLE", [1.5, -1e-30, 1e300, nothing], ["1.5", "-1e-30", "1e+300", nothing]],
    ["yes", "BOOLEAN", [true, false, true, nothing], ["true", "false", "true", nothing]],
    ["text", "VARCHAR", ["a\n\"b\" ü", "", "'", nothing], ["a\n\"b\" ü", "", "'", nothing]],
    ["list", "INTEGER[]", [[1, 2], [], [3], nothing], ["[1, 2]", "[]", "[3]", nothing]],
    ["object", "VARCHAR", [{ a: 1 }, {}, { b: [1, "c"] }, nothing], ['{ "a": 1 }', "{ }", '{ "b": [ 1, "c" ] }', nothing]],
  ];
  const at = (row: number, which: 2 | 3): Row => Object.fromEntries(columns.map((column) => [column[0], column[which][row]]));
  const ring = [[0, 0], [3, 0], [3, 3], [0, 0]], line = [[0, 0], [1, 1]];
  const shapes: [string | null, object | null][] = [
    ["POINT (13.4 52.5)", { type: "Point", coordinates: [13.4, 52.5] }],
    ["MULTIPOLYGON (((0 0, 3 0, 3 3, 0 0)))", { type: "MultiPolygon", coordinates: [[ring]] }],
    ["LINESTRING (0 0, 1 1)", { type: "LineString", coordinates: line }],
    ["GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (0 0, 1 1))", { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [1, 2] }, { type: "LineString", coordinates: line }] }],
  ];
  const more: [string | null, object | null][] = [
    ["POINT Z (13.4 52.5 34)", { type: "Point", coordinates: [13.4, 52.5, 34] }],
    ["POLYGON ((0 0, 3 0, 3 3, 0 0))", { type: "Polygon", coordinates: [ring] }],
    ["MULTIPOINT (0 0, 1 1)", { type: "MultiPoint", coordinates: line }],
    ["MULTILINESTRING ((0 0, 1 1))", { type: "MultiLineString", coordinates: [line] }],
    [null, null],
  ];
  const kinds: [string, (features: { properties: Row; geometry: object | null }[]) => string][] = [
    ["a collection", (features) => JSON.stringify({ type: "FeatureCollection", name: ' Größe <&> "q"', features: features.map((f) => ({ type: "Feature", ...f })) })],
    ["a feature on each line", (features) => features.map((f) => JSON.stringify({ type: "Feature", ...f })).join("\n")],
    ["TopoJSON", (features) => JSON.stringify({ type: "Topology", arcs: [], objects: { ' Größe <&> "q"': { type: "GeometryCollection", geometries: features.map((f) => ({ type: "Point", coordinates: [13.4, 52.5], properties: f.properties })) } } })],
  ];
  it.each(kinds)("is stored value for value: %s", async (kind, write) => {
    const { types, rows } = await stored("values.geojson", write(shapes.map(([, geometry], i) => ({ properties: at(i, 2), geometry }))));
    expect(types).toMatchObject(Object.fromEntries(columns.map(([name, type]) => [name, type])));
    expect(rows).toEqual(shapes.map(([text], i) => ({ OGC_FID: String(i), ...(kind === "TopoJSON" ? { id: null } : {}), ...at(i, 3), geom: kind === "TopoJSON" ? "POINT (13.4 52.5)" : text })));
    if (kind === "TopoJSON") return;
    expect((await stored("more.geojson", write(more.map(([, geometry]) => ({ properties: { day: day[0] }, geometry }))))).rows).toEqual(more.map(([geom], i) => ({ OGC_FID: String(i), day: day[0], geom })));
  });

  it.each(kinds.slice(0, 2))("is stored value for value where a property has a name of JSON-FG's: %s", async (_kind, write) => {
    const { types, rows } = await stored("named.geojson", write(day.map((d) => ({ properties: { featureType: "road", day: d, at: `${d}T00:30:00+02:00` }, geometry: shapes[0][1] }))));
    expect(types).toMatchObject({ day: "DATE", at: "TIMESTAMP WITH TIME ZONE" });
    expect(rows).toEqual([["1849-12-31"], ["1969-12-30"], ["1969-12-31"], ["2026-12-23"]].map(([before], i) => ({ OGC_FID: String(i), featureType: "road", day: day[i], at: `${before} 22:30:00`, geom: shapes[0][0] })));
  });

  it.each([
    ["a name that stands twice", '{"type":"Feature","properties":{"day":"2000-01-01","day":"1969-12-31"},"geometry":null}'],
    ["properties that stand twice", '{"type":"Feature","properties":{"day":"2000-01-01"},"properties":{"day":"1969-12-31"},"geometry":null}'],
    ["properties in two letter cases", '{"type":"Feature","Properties":{"day":"1969-12-31"},"properties":{"day":"2000-01-01"},"geometry":null}'],
    ["a type in two letter cases", '{"TYPE":"Point","coordinates":[1,2],"type":"Feature","properties":{"day":"1969-12-31"}}', null],
    ["its names in single quotes", `{'type':'Feature','properties':{'day':'1969-12-31'},'geometry':null}`],
    ["its properties beside the member of that name", '{"type":"Feature","properties":null,"day":"1969-12-31","geometry":null}'],
    ["a shape and no feature", '{"type":"Point","coordinates":[1,2],"properties":{"day":"1969-12-31"}}', null],
  ])("has the dates the reader finds where a line has %s", async (_what, odd, last: string | null = "1969-12-31") => {
    const { rows } = await stored("odd.geojson", `{"type":"Feature","properties":{"day":"1850-01-01"},"geometry":null}\n${odd}`);
    expect(rows.map((row) => row.day)).toEqual(["1850-01-01", last]);
  });

  it("is stored value for value: the JSON of ArcGIS", async () => {
    const { types, rows } = await stored("values.json", JSON.stringify({
      geometryType: "esriGeometryPoint", spatialReference: { wkid: 4326 },
      fields: [["day", "Date"], ["whole", "Integer"], ["real", "Double"], ["text", "String"]].map(([name, type]) => ({ name, type: `esriFieldType${type}`, alias: name })),
      features: day.map((d, i) => ({ attributes: { day: Date.parse(d), whole: i, real: i + 0.5, text: d }, geometry: { x: 13.4, y: 52.5 } })),
    }));
    expect(types).toMatchObject({ day: "TIMESTAMP", whole: "INTEGER", real: "DOUBLE", text: "VARCHAR" });
    expect(rows).toEqual(day.map((d, i) => ({ OGC_FID: String(i), day: `${d} 00:00:00`, whole: String(i), real: `${i}.5`, text: d, geom: "POINT (13.4 52.5)" })));
  });
});

describe("a Shapefile", () => {
  /** A dBase table: text, whole number, number, yes or no, date. */
  function dbf(rows: string[][], last = "Größe &"): Buffer {
    const fields: [string, string, number, number][] = [["name", "C", 20, 0], ["whole", "N", 9, 0], ["real", "N", 12, 3], ["yes", "L", 1, 0], ["day", "D", 8, 0], [last, "D", 8, 0]];
    const head = Buffer.alloc(32 + 32 * fields.length + 1), size = 1 + fields.reduce((sum, f) => sum + f[2], 0);
    head[0] = 3; head.writeUInt32LE(rows.length, 4); head.writeUInt16LE(head.length, 8); head.writeUInt16LE(size, 10); head[head.length - 1] = 13;
    fields.forEach(([name, kind, length, decimals], i) => { head.write(name, 32 + 32 * i, "utf8"); head.write(kind, 43 + 32 * i); head[48 + 32 * i] = length; head[49 + 32 * i] = decimals; });
    return Buffer.concat([head, ...rows.map((row) => Buffer.concat([Buffer.from(" "), ...row.map((value, i) => { const cell = Buffer.alloc(fields[i][2], " "); cell.write(value); return cell; })])), Buffer.from([26])]);
  }
  const values = dbf([["Straße", "1", "1.500", "T", "18500101", "19691231"], ["", "-2", "-0.250", "F", "19691231", "19700101"], ["b", "", "", "?", "19700101", ""], ["c", "0", "0.000", "T", "20261224", "18991231"]]);
  it.each([
    ["Point", ["POINT (13.4 52.5)", "POINT (1 2)", "POINT (3 4)", "POINT (5 6)"]],
    ["PointZ", ["POINT Z (13.4 52.5 34)", "POINT Z (1 2 3)", "POINT Z (3 4 5)", "POINT Z (5 6 7)"]],
    ["MultiPoint", ["MULTIPOINT (0 0, 1 1)", "MULTIPOINT (1 1)", "MULTIPOINT (2 2)", "MULTIPOINT (3 3)"]],
    ["Polyline", ["LINESTRING (0 0, 1 1)", "MULTILINESTRING ((0 0, 1 1), (2 2, 3 3))", "LINESTRING (1 1, 2 2)", "LINESTRING (5 5, 6 6)"]],
    ["Polygon", ["POLYGON ((0 0, 3 3, 3 0, 0 0))", "MULTIPOLYGON (((0 0, 1 1, 1 0, 0 0)), ((5 5, 6 6, 6 5, 5 5)))", "POLYGON ((0 0, 1 1, 1 0, 0 0))", "POLYGON ((0 0, 2 2, 2 0, 0 0))"]],
  ])("is stored value for value: %s", async (kind, shapes) => {
    const file = path.join(dir, " Orte & <Größe>.shp");
    await withConnection((conn) => conn.run(`COPY (SELECT ST_GeomFromText(unnest([${shapes.map(lit).join(", ")}])) AS geom, 1 AS id) TO ${lit(file)} (FORMAT GDAL, DRIVER 'ESRI Shapefile', SRS 'EPSG:4326')`));
    const members = await Promise.all(["shp", "shx", "prj"].map(async (end) => ({ name: ` Orte & <Größe>.${end}`, data: await readFile(file.replace(/shp$/, end)) })));
    const { types, rows } = await stored("values.zip", buildZip([...members, { name: " Orte & <Größe>.dbf", data: values }, { name: " Orte & <Größe>.cpg", data: "UTF-8" }]));
    expect(types).toMatchObject({ name: "VARCHAR", whole: "INTEGER", real: "DOUBLE", yes: "VARCHAR", day: "DATE", "Größe &": "DATE" });
    expect(rows).toEqual([
      { OGC_FID: "0", name: "Straße", whole: "1", real: "1.5", yes: "T", day: day[0], "Größe &": day[1], geom: shapes[0] },
      { OGC_FID: "1", name: null, whole: "-2", real: "-0.25", yes: "F", day: day[1], "Größe &": day[2], geom: shapes[1] },
      { OGC_FID: "2", name: "b", whole: null, real: null, yes: "?", day: day[2], "Größe &": null, geom: shapes[2] },
      { OGC_FID: "3", name: "c", whole: "0", real: "0.0", yes: "T", day: day[3], "Größe &": "1899-12-31", geom: shapes[3] },
    ]);
  });

  it("with a date column that has no name is refused", async () => {
    const file = path.join(dir, "days.shp");
    await withConnection((conn) => conn.run(`COPY (SELECT ST_Point(1, 2) AS geom, 1 AS id) TO ${lit(file)} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
    const members = await Promise.all(["shp", "shx"].map(async (end) => ({ name: `days.${end}`, data: await readFile(file.replace(/shp$/, end)) })));
    await expect(stored("days.zip", buildZip([...members, { name: "days.dbf", data: dbf([["a", "1", "1", "T", "18500101", "19691231"]], "") }]))).rejects.toThrow(/^The file could not be read as shapefile: its dates cannot be read$/);
  });
});

describe("a GeoPackage", () => {
  /** A layer of this name, with a table's worth of values and its row numbers. */
  async function layer(columns: [name: string, type: string, values: unknown[]][], shapes: (string | null)[], fids: readonly number[], counted: number | null): Promise<Buffer> {
    const file = path.join(dir, "made.gpkg"), wkb = await withConnection(async (conn) => (await conn.runAndReadAll(`SELECT hex(ST_AsWKB(ST_GeomFromText(unnest([${shapes.map((shape) => shape ? lit(shape) : "NULL").join(", ")}])))) AS hex`)).getRowObjects().map((row) => row.hex));
    rmSync(file, { force: true });
    buildGpkg(file, []);
    const db = new Database(file);
    try {
      db.exec(`CREATE TABLE " Orte & <1>" (fid INTEGER PRIMARY KEY AUTOINCREMENT, ${columns.map(([name, type]) => `${ident(name)} ${type}`).join(", ")}, geom GEOMETRY)`);
      db.exec("INSERT INTO gpkg_contents (table_name, data_type, identifier, srs_id) VALUES (' Orte & <1>', 'features', 'places', 4326); INSERT INTO gpkg_geometry_columns VALUES (' Orte & <1>', 'geom', 'GEOMETRY', 4326, 2, 0)");
      if (counted !== null) db.exec(`CREATE TABLE gpkg_ogr_contents (table_name TEXT NOT NULL PRIMARY KEY, feature_count INTEGER DEFAULT NULL); INSERT INTO gpkg_ogr_contents VALUES (' Orte & <1>', ${counted})`);
      const insert = db.prepare(`INSERT INTO " Orte & <1>" VALUES (?, ${columns.map(() => "?").join(", ")}, ?)`), head = Buffer.from([71, 80, 0, 1, 230, 16, 0, 0]);
      fids.forEach((fid, i) => insert.run(fid, ...columns.map(([, , values]) => values[i]), wkb[i] ? Buffer.concat([head, Buffer.from(String(wkb[i]), "hex")]) : null));
    } finally { db.close(); }
    return readFile(file);
  }
  const columns: [name: string, type: string, written: unknown[], stored: unknown[], as: string][] = [
    ["day", "DATE", day, day, "DATE"],
    ['Größe "<&>"', "DATE", ["0001-01-01", "9999-12-31", nothing, "1899-12-31"], ["0001-01-01", "9999-12-31", nothing, "1899-12-31"], "DATE"],
    ["at", "DATETIME", ["1850-01-01T00:00:00Z", "1969-12-31T23:59:59.500Z", "2016-12-31T23:59:60Z", nothing], ["1850-01-01 00:00:00", "1969-12-31 23:59:59.5", "2017-01-01 00:00:00", nothing], "TIMESTAMP WITH TIME ZONE"],
    ["no date", "DATE", ["", "unknown", nothing, "2026-12-24"], [nothing, nothing, nothing, "2026-12-24"], "DATE"],
    ["no time", "DATETIME", ["", "unknown", nothing, "2026-12-24T10:00:00Z"], [nothing, nothing, nothing, "2026-12-24 10:00:00"], "TIMESTAMP WITH TIME ZONE"],
    ["one zone", "DATETIME", ["1969-12-31T23:30:00+02:00", "2026-06-01T10:00:00+02:00", nothing, "1850-01-01T01:00:00+02:00"], ["1969-12-31 21:30:00", "2026-06-01 08:00:00", nothing, "1849-12-31 23:00:00"], "TIMESTAMP WITH TIME ZONE"],
    ["zoned", "DATETIME", ["1969-12-31T23:30:00+02:00", "2026-06-01T10:00:00-05:30", "2026-06-01T10:00:00", "2026-06-01T10:00Z"], ["1969-12-31 21:30:00", "2026-06-01 15:30:00", "2026-06-01 10:00:00", "2026-06-01 10:00:00"], "TIMESTAMP WITH TIME ZONE"],
    ["short", "DATETIME", ["1960-06-01", "2026-06-01", "2026-06-01T10:00", "1960-06-01 10:00 +02:00"], ["1960-06-01 00:00:00", "2026-06-01 00:00:00", "2026-06-01 10:00:00", "1960-06-01 08:00:00"], "TIMESTAMP WITH TIME ZONE"],
    ["yes", "BOOLEAN", [1, 0, nothing, 1], ["true", "false", nothing, "true"], "BOOLEAN"],
    ["tiny", "TINYINT", [7, -128, nothing, 0], ["7", "-128", nothing, "0"], "INTEGER"],
    ["small", "SMALLINT", [-300, 32767, nothing, 0], ["-300", "32767", nothing, "0"], "SMALLINT"],
    ["medium", "MEDIUMINT", [70000, -2147483648, nothing, 0], ["70000", "-2147483648", nothing, "0"], "INTEGER"],
    ["wide", "INTEGER", [9007199254740993n, -5, nothing, 0], ["9007199254740993", "-5", nothing, "0"], "BIGINT"],
    ["single", "FLOAT", [1.5, -0.25, nothing, 0], ["1.5", "-0.25", nothing, "0.0"], "FLOAT"],
    ["double", "DOUBLE", [2.25, 1e300, nothing, 0], ["2.25", "1e+300", nothing, "0.0"], "DOUBLE"],
    ["text", "TEXT", ["a\n\"b\" ü", "", nothing, "'"], ["a\n\"b\" ü", "", nothing, "'"], "VARCHAR"],
    ["bytes", "BLOB", [Buffer.from([0, 1, 255]), Buffer.alloc(0), nothing, Buffer.from("a")], ["\\x00\\x01\\xFF", "", nothing, "a"], "BLOB"],
  ];
  it.each([
    ["the simple kinds", ["POINT (13.4 52.5)", "LINESTRING (0 0, 1 1)", "POLYGON ((0 0, 3 0, 3 3, 0 0), (1 0.5, 2 0.5, 2 1, 1 0.5))", null]],
    ["the kinds of many", ["MULTIPOINT (0 0, 1 1)", "MULTILINESTRING ((0 0, 1 1), (2 2, 3 3))", "MULTIPOLYGON (((0 0, 3 0, 3 3, 0 0)))", "GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (0 0, 1 1))"]],
    ["heights and empty ones", ["POINT Z (1 2 3)", "LINESTRING EMPTY", "POLYGON Z ((0 0 1, 3 0 2, 3 3 3, 0 0 1))", "MULTIPOINT Z (0 0 1, 1 1 2)"]],
  ])("is stored value for value: %s, with every row there and with rows deleted", async (_what, shapes) => {
    for (const [fids, counted] of [[[1, 2, 3, 4], 4], [[2, 5, 6, 90], null]] as const) {
      const { types, rows } = await stored("values.gpkg", await layer(columns.map(([name, type, written]) => [name, type, written]), shapes, fids, counted));
      expect(types).toMatchObject(Object.fromEntries(columns.map(([name, , , , as]) => [name, as])));
      expect(rows).toEqual(shapes.map((geom, i) => ({ fid: String(fids[i]), ...Object.fromEntries(columns.map(([name, , , values]) => [name, values[i]])), geom })));
    }
  });

  /** Fifty rows, the later ones with the earlier days, and the day once more as text. */
  const indexed = (change: string): Buffer => {
    const file = path.join(dir, "made.gpkg");
    buildGpkg(file, [{ name: "harbours", kind: "points", rows: Array.from({ length: 50 }, (_, i) => [i, 1, `harbour ${i}`]) }]);
    const db = new Database(file);
    try {
      db.exec(`ALTER TABLE harbours ADD COLUMN written TEXT; ALTER TABLE harbours ADD COLUMN day DATE; ALTER TABLE harbours ADD COLUMN at DATETIME;
        UPDATE harbours SET written = date('2020-03-01', -fid || ' days'); UPDATE harbours SET day = written, at = written || 'T10:00:00Z'; ${change}`);
    } finally { db.close(); }
    return readFileSync(file);
  };
  const view = (columns: string) => `CREATE VIEW seen AS SELECT ${columns} FROM harbours; UPDATE gpkg_contents SET table_name = 'seen'; UPDATE gpkg_geometry_columns SET table_name = 'seen'`;
  it.each([
    ["on its one date column", "ALTER TABLE harbours DROP COLUMN at; CREATE INDEX days ON harbours (day)"],
    ["on a date and a time together", "CREATE INDEX days ON harbours (day, at)"],
    ["on every column but the geometry", "CREATE INDEX days ON harbours (day, at, written, name)"],
    ["and rows deleted", "ALTER TABLE harbours DROP COLUMN at; CREATE INDEX days ON harbours (day); DELETE FROM harbours WHERE fid % 9 = 0"],
    ["and row numbers past 32 bits", "CREATE INDEX days ON harbours (day); UPDATE harbours SET fid = fid + 5000000000 WHERE fid > 25"],
    ["under a view", `CREATE INDEX days ON harbours (day); ${view("fid, geom, name, written, day")}`],
    ["under a view that shows no row number", `CREATE INDEX days ON harbours (day); ${view("geom, written, day")}`],
  ])("has each date in its own row, with an index %s", async (_what, change) => {
    const { rows } = await stored("indexed.gpkg", indexed(change), "an upload");
    expect(rows).toHaveLength(change.includes("DELETE") ? 45 : 50);
    expect(rows.filter((row) => row.day !== row.written || row.at && row.at !== `${row.written} 10:00:00`)).toEqual([]);
  });

  it("has its dates refused where the rows come in another order for them", async () => {
    const file = path.join(dir, "an upload");
    await writeFile(file, indexed(""));
    await withTrustedOperation({ kind: "import", name: "test import" }, () => withConnection(async (conn) => {
      const { from } = await fileRelation(conn, "geopackage", file, "harbours"), dates = /read_parquet\('(.+?)'\)/.exec(from)![1];
      const wrong = async () => (await conn.runAndReadAll(`SELECT count(*) FROM ${from} WHERE day::VARCHAR <> written`)).getRowsJson().flat();
      expect(await wrong()).toEqual(["0"]);
      await conn.run(`CREATE TEMP TABLE kept AS SELECT * FROM read_parquet(${lit(dates)})`);
      await conn.run(`COPY (SELECT * FROM kept ORDER BY here DESC) TO ${lit(dates)} (FORMAT PARQUET)`);
      await expect(wrong()).rejects.toThrow("its dates cannot be read");
    }));
  });
});

it("dates are refused where the file gives another number of rows for them", async () => {
  const file = path.join(dir, "days.geojson"), line = (d: string) => JSON.stringify({ type: "Feature", properties: { day: d }, geometry: null });
  await writeFile(file, day.map(line).join("\n"));
  await withTrustedOperation({ kind: "import", name: "test import" }, () => withConnection(async (conn) => {
    const { from } = await fileRelation(conn, "geojson", file), dates = /read_parquet\('(.+?)'\)/.exec(from)![1];
    // A file with a feature on each line is not read whole for its dates.
    expect(await readdir(path.dirname(dates))).toEqual(["dates.parquet"]);
    const days = async () => (await conn.runAndReadAll(`SELECT day::VARCHAR FROM ${from}`)).getRowsJson().flat();
    expect(await days()).toEqual(day);
    await conn.run(`CREATE TEMP TABLE kept AS SELECT * FROM read_parquet(${lit(dates)})`);
    for (const rows of ["LIMIT 3", "UNION ALL SELECT true, DATE '2000-01-01'"]) {
      await conn.run(`COPY (SELECT * FROM kept ${rows}) TO ${lit(dates)} (FORMAT PARQUET)`);
      await expect(days()).rejects.toThrow("its dates cannot be read");
    }
  }));
});

it("a KML file is stored value for value", async () => {
  const place = (name: string, shape: string) => `<Placemark><name>${name}</name><description>1850-01-01</description><TimeStamp><when>1850-01-01</when></TimeStamp>${shape}</Placemark>`;
  const ring = "<outerBoundaryIs><LinearRing><coordinates>0,0 3,0 3,3 0,0</coordinates></LinearRing></outerBoundaryIs>";
  const { types, rows } = await stored("values.kml", `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>d</name>${[
    place("1969-12-31", "<Point><coordinates>13.4,52.5</coordinates></Point>"), place("b &amp; ü", "<LineString><coordinates>0,0 1,1</coordinates></LineString>"),
    place("c", `<Polygon>${ring}</Polygon>`), place("d", "<MultiGeometry><Point><coordinates>1,2</coordinates></Point><LineString><coordinates>0,0 1,1</coordinates></LineString></MultiGeometry>"),
  ].join("")}</Document></kml>`);
  expect(types).toMatchObject({ Name: "VARCHAR", Description: "VARCHAR" });
  expect(rows).toEqual([["1969-12-31", "POINT (13.4 52.5)"], ["b & ü", "LINESTRING (0 0, 1 1)"], ["c", "POLYGON ((0 0, 3 0, 3 3, 0 0))"], ["d", "GEOMETRYCOLLECTION (POINT (1 2), LINESTRING (0 0, 1 1))"]]
    .map(([Name, geom], i) => ({ OGC_FID: String(i), Name, Description: "1850-01-01", geom })));
});
