import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGpkg } from "../../../test-support/gpkg";
import { ARCGIS, GRIDS } from "../../../test-support/grids";
import { buildZip } from "../../../test-support/zip";
import { isCanonicalEquivalent } from "@/lib/crs";
import { withConnection } from "@/lib/duckdb";
import { geometryRevision } from "@/lib/geometry/read";
import { setGeometry } from "@/lib/geometry/service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { getTableByName } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { withTrustedOperation } from "@/lib/trusted-operation";
import { crsFromType, fileRelation } from "./file-reader";
import { ingestSource } from "./gdal-formats";
import { refreshTable } from "./refresh";
import { importFromUrl } from "./remote";
import { pageOf } from "./shapefile-text";
import { ident, lit } from "./sql";

/** One made-up file of each kind, with every kind of column and geometry it can
 * hold, and what is stored of it: the values, and not only their number. */
let dir: string, remote: Buffer;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => ({ statusCode: 200, headers: {}, body: Readable.from([remote]) })) }));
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

  describe("with a column by the name the reader has for a row's number", () => {
    const given = (props: Row[], ids: (number | string | undefined)[] = []) => props.map((properties, i) => ({ type: "Feature", ...(ids[i] === undefined ? {} : { id: ids[i] }), properties, geometry: { type: "Point", coordinates: [i, 2] } }));
    const all = (features: object[]) => JSON.stringify({ type: "FeatureCollection", features }), lines = (features: object[]) => features.map((one) => JSON.stringify(one)).join("\n");
    const kept = (name: string, more: (i: number) => Row = () => ({})) => [7, 5].map((n, i) => ({ fid: String(i), ...more(i), [name]: String(n), day: day[i], geom: `POINT (${i} 2)` }));
    const own = (name: string, more: Row = {}) => [7, 5].map((n, i) => ({ [name]: n, day: day[i], ...more }));
    it.each<[string, string, Row[]]>([
      ["no ids", all(given(own("ogc_fid"))), kept("ogc_fid")],
      ["no ids, a feature on each line", lines(given(own("OGC_FID"))), kept("OGC_FID")],
      ["numbers for ids", all(given(own("ogc_fid"), [50, 40])), kept("ogc_fid", (i) => ({ fid: ["50", "40"][i] }))],
      ["numbers for ids, a feature on each line", lines(given(own("ogc_fid"), [50, 40])), kept("ogc_fid", (i) => ({ fid: ["50", "40"][i] }))],
      ["words for ids", all(given(own("ogc_fid"), ["roads.7", "roads.5"])), kept("ogc_fid", (i) => ({ id: ["roads.7", "roads.5"][i] }))],
      ["ids and a column fid of its own", all(given(own("ogc_fid", { FID: 1, fid_: 2 }), [50, 40])), kept("ogc_fid", (i) => ({ fid__: ["50", "40"][i], FID: "1", fid_: "2" })).map(({ fid, ...row }) => { void fid; return row; })],
      ["TopoJSON", JSON.stringify({ type: "Topology", arcs: [], objects: { x: { type: "GeometryCollection", geometries: own("ogc_fid").map((properties, i) => ({ type: "Point", coordinates: [i, 2], properties })) } } }), kept("ogc_fid", () => ({ id: null }))],
    ])("keeps it, and the ids beside it: %s", async (_what, text, expected) => {
      const { types, rows } = await stored("numbered.geojson", text);
      expect(rows.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, typeof value === "number" ? String(value) : value])))).toEqual(expected);
      expect(types).toMatchObject({ day: "DATE" });
    });
    it("keeps it where it holds dates", async () => {
      for (const write of [all, lines]) expect((await stored("numbered.geojson", write(given([{ ogc_fid: day[0] }, { ogc_fid: day[1] }])))).rows).toEqual([0, 1].map((i) => ({ fid: String(i), ogc_fid: day[i], geom: `POINT (${i} 2)` })));
    });
    it("keeps it in the JSON of ArcGIS, in a system of its own", async () => {
      const [x, y, lon, lat] = GRIDS[25832][0];
      const { rows } = await stored("numbered.json", JSON.stringify({ geometryType: "esriGeometryPoint", fields: [{ name: "ogc_fid", type: "esriFieldTypeInteger", alias: "ogc_fid" }], features: [{ attributes: { ogc_fid: 7 }, geometry: { x, y, spatialReference: { wkid: 25832 } } }] }));
      expect(rows).toMatchObject([{ fid: "0", ogc_fid: "7" }]);
      const [, east, north] = /^POINT \((\S+) (\S+)\)$/.exec(String(rows[0].geom))!;
      expect([Number(east), Number(north)]).toEqual([expect.closeTo(lon, 7), expect.closeTo(lat, 7)]);
    });
  });

  it.each([
    ["a name that stands twice", '{"type":"Feature","properties":{"day":"2000-01-01","day":"1969-12-31"},"geometry":null}'],
    ["properties that stand twice", '{"type":"Feature","properties":{"day":"2000-01-01"},"properties":{"day":"1969-12-31"},"geometry":null}'],
    ["properties in two letter cases", '{"type":"Feature","Properties":{"day":"1969-12-31"},"properties":{"day":"2000-01-01"},"geometry":null}'],
    ["a type in two letter cases", '{"TYPE":"Point","coordinates":[1,2],"type":"Feature","properties":{"day":"1969-12-31"}}'],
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

describe("a JSON file in a projection of its own is stored in WGS 84", () => {
  // Berlin, in degrees and as three systems have it.
  const degrees = [13.405, 52.52], mercator = [1492237.774, 6894699.801], utm = [391779.259, 5820072.159];
  const geojson = (at: number[], name?: string) => JSON.stringify({ type: "FeatureCollection", ...(name ? { crs: { type: "name", properties: { name } } } : {}), features: [{ type: "Feature", properties: { a: 1 }, geometry: { type: "Point", coordinates: at } }] });
  const arcgis = ([x, y]: number[], spatialReference?: object) => JSON.stringify({ geometryType: "esriGeometryPoint", ...(spatialReference ? { spatialReference } : {}), fields: [{ name: "a", type: "esriFieldTypeInteger", alias: "a" }], features: [{ attributes: { a: 1 }, geometry: { x, y } }] });
  it.each<[string, string, boolean]>([
    ["GeoJSON that names none", geojson(degrees), false],
    ["GeoJSON with heights", geojson([...degrees, 34]), false],
    ["GeoJSON in WGS 84 by name", geojson(degrees, "urn:ogc:def:crs:OGC:1.3:CRS84"), false],
    ["GeoJSON in Web Mercator", geojson(mercator, "urn:ogc:def:crs:EPSG::3857"), false],
    ["GeoJSON in Web Mercator with heights", geojson([...mercator, 34], "EPSG:3857"), false],
    ["GeoJSON in UTM", geojson(utm, "urn:ogc:def:crs:EPSG::25833"), false],
    ["ArcGIS in WGS 84", arcgis(degrees, { wkid: 4326 }), false],
    ["ArcGIS in Web Mercator", arcgis(mercator, { wkid: 102100, latestWkid: 3857 }), false],
    ["ArcGIS in Web Mercator by ArcGIS's number alone", arcgis(mercator, { wkid: 102100 }), false],
    ["ArcGIS that names none, which is told", arcgis(degrees), true],
  ])("%s", async (_what, text, assumed) => {
    const file = path.join(dir, "berlin.json");
    await writeFile(file, text);
    const [table] = (await ingestSource(testAccountScope(), file, "berlin.json")).tables;
    expect([table.crsAssumed, table.geometryType]).toEqual([assumed, "POINT"]);
    const [[type, x, y, z]] = await withConnection(async (conn) => (await conn.runAndReadAll(`SELECT typeof(geom), ST_X(geom), ST_Y(geom), ST_Z(geom) FROM read_parquet(${lit(path.join(dir, "data", table.file))})`)).getRows());
    expect(isCanonicalEquivalent(String(type))).toBe(true);
    expect(x).toBeCloseTo(degrees[0], 4);
    expect(y).toBeCloseTo(degrees[1], 4);
    expect(z).toBe(text.includes(",34]") ? 34 : null);
  });

  /** Points as a file of each kind has them. */
  const named = (name: string) => ({ type: "name", properties: { name } });
  const points = (at: number[][], more: object = {}, inGeometry: object = {}) => JSON.stringify({ type: "FeatureCollection", ...more, features: at.map((coordinates, a) => ({ type: "Feature", properties: { a }, geometry: { type: "Point", ...inGeometry, coordinates } })) });
  const query = (at: number[][], spatialReference: object) => JSON.stringify({ geometryType: "esriGeometryPoint", spatialReference, fields: [{ name: "a", type: "esriFieldTypeInteger", alias: "a" }], features: at.map(([x, y], a) => ({ attributes: { a }, geometry: { x, y } })) });
  const topology = (at: number[][], more: object = {}) => JSON.stringify({ type: "Topology", ...more, objects: { places: { type: "GeometryCollection", geometries: at.map((coordinates, a) => ({ type: "Point", properties: { a }, coordinates })) } }, arcs: [] });
  async function imported(text: string) {
    const file = path.join(dir, "grid.json");
    await writeFile(file, text);
    const [table] = (await ingestSource(testAccountScope(), file, "grid.json")).tables;
    const at = await withConnection(async (conn) => (await conn.runAndReadAll(`SELECT ST_X(geom), ST_Y(geom) FROM read_parquet(${lit(path.join(dir, "data", table.file))}) ORDER BY a`)).getRows() as [number, number][]);
    return { at, assumed: table.crsAssumed };
  }
  const refused = (why: string) => ({ code: "malformed_file", status: 422, message: `The file could not be read as geojson: ${why}` });

  const ways: [string, (epsg: string, at: number[][]) => string][] = [
    ["ArcGIS JSON by its number", (epsg, at) => query(at, { wkid: ARCGIS[epsg].wkid })],
    ["ArcGIS JSON by its latest number", (epsg, at) => query(at, { wkid: ARCGIS[epsg].wkid, latestWkid: Number(epsg) })],
    ["ArcGIS JSON written out", (epsg, at) => query(at, { wkt: ARCGIS[epsg].wkt })],
    ["GeoJSON by a urn", (epsg, at) => points(at, { crs: named(`urn:ogc:def:crs:EPSG::${epsg}`) })],
    ["GeoJSON by EPSG:", (epsg, at) => points(at, { crs: named(`EPSG:${epsg}`) })],
    ["GeoJSON by EPSG: as plain text", (epsg, at) => points(at, { crs: `EPSG:${epsg}` })],
    ["GeoJSON, one feature on each line", (epsg, at) => at.map((coordinates, a) => JSON.stringify({ type: "Feature", crs: named(`EPSG:${epsg}`), properties: { a }, geometry: { type: "Point", coordinates } })).join("\n")],
    ["TopoJSON", (epsg, at) => topology(at, { crs: named(`EPSG:${epsg}`) })],
  ];
  it.each(Object.keys(GRIDS).flatMap((epsg) => ways.map(([way, make]) => [epsg, way, make] as const)))("a grid in EPSG:%s, %s, lies within a millimetre of where it should", async (epsg, _way, make) => {
    const { at, assumed } = await imported(make(epsg, GRIDS[epsg].map(([x, y]) => [x, y])));
    expect(assumed).toBe(false);
    expect(at).toHaveLength(9);
    const off = GRIDS[epsg].map(([, , lon, lat], i) => Math.hypot((at[i][0] - lon) * Math.cos(lat * Math.PI / 180), at[i][1] - lat) * 111_320_000);
    expect(Math.max(...off)).toBeLessThan(1);
  });

  const degrees9 = GRIDS[2056].map(([, , lon, lat]) => [lon, lat]);
  it.each<[string, object]>([
    ["none", {}], ["an empty one", { crs: null }],
    ...["urn:ogc:def:crs:OGC:1.3:CRS84", "urn:ogc:def:crs:OGC::CRS84", "OGC:CRS84", "CRS84", "http://www.opengis.net/def/crs/OGC/1.3/CRS84", "urn:ogc:def:crs:EPSG::4326", "EPSG:4326", "epsg:4326", "WGS84", "WGS 84", "EPSG:4979",
      "4326", "EPSG4326", "EPSG 4326", "EPSG::4326", " EPSG:4326 ", "ESRI:4326", "WGS-84", "WGS_84", "WGS1984", "WGS 1984", "WGS_1984", "GCS_WGS_1984", "World Geodetic System 1984", "OGC:1.3:CRS84", "urn:ogc:def:crs:OGC:1.3:CRS:84", "epsg.io/4326", "", " ", "0", "false", "none", "Unknown", "undefined"].map((name): [string, object] => [name, { crs: named(name) }]),
    ["the number 4326", { crs: { type: "EPSG", properties: { code: 4326 } } }], ["plain text", { crs: "EPSG:4326" }],
    ["a name without a type", { crs: { properties: { name: "EPSG:4326" } } }], ["a bare 4326", { crs: 4326 }],
    ...["", "none", 0, false, {}, [], { type: "name" }, { type: "name", properties: null }, { type: "name", properties: { name: null } }].map((crs): [string, object] => [JSON.stringify(crs), { crs }]),
  ])("a GeoJSON whose crs is %s comes out as it stands", async (_name, more) => {
    expect(await imported(points(degrees9, more))).toEqual({ at: degrees9, assumed: false });
    expect(await imported(points(degrees9.map((at) => [...at, 5]), more))).toEqual({ at: degrees9, assumed: false });
  });

  const remedy = (member: string) => `. Name it by its EPSG number, such as "EPSG:25832", or remove the "${member}" if the coordinates are longitude and latitude`;
  it.each<[string, object, string]>([
    ["nonsense", { crs: named("nonsense") }, '"nonsense"'],
    ["a number nobody gave out", { crs: named("EPSG:999999") }, '"EPSG:999999"'],
    ["a number of that sort by itself", { crs: { type: "EPSG", properties: { code: 999999 } } }, '"999999"'],
    ["plain text", { crs: "Gauß-Krüger" }, '"Gauß-Krüger"'],
    ["a bare number", { crs: 25832 }, '"25832"'],
    ["another number written loosely", { crs: named("EPSG 25832") }, '"EPSG 25832"'],
    ["a urn of something else", { crs: { type: "OGC", properties: { urn: "urn:ogc:def:datum:EPSG::6326" } } }, '"urn:ogc:def:datum:EPSG::6326"'],
    ["a list", { crs: ["EPSG:25832"] }, '"["EPSG:25832"]"'],
    ["a kind nobody knows", { crs: { type: "proj4", properties: { proj4: "+proj=utm +zone=32" } } }, '"{"type":"proj4","properties":{"proj4":"+proj=utm +zone=32"}}"'],
    ["a good name in such a kind", { crs: { type: "office", properties: { name: "EPSG:25832" } } }, '"{"type":"office","properties":{"name":"EPSG:25832"}}"'],
    ["a good name in no kind", { crs: { properties: { name: "EPSG:25832" } } }, '"{"properties":{"name":"EPSG:25832"}}"'],
    ["a whole definition", { crs: { type: "GeographicCRS", name: "Köln" } }, '"{"type":"GeographicCRS","name":"Köln"}"'],
  ])("a crs that cannot be read is said to be so: %s", async (_what, more, name) => {
    const why = `its "crs" names a coordinate system Dezfil does not know: ${name}${remedy("crs")}`;
    for (const at of [degrees9, degrees9.map((one) => [...one, 5])]) await expect(imported(points(at, more))).rejects.toMatchObject(refused(why));
    await expect(imported(topology(degrees9, more))).rejects.toMatchObject(refused(why));
  });
  it("a crs far behind the features counts as one at the start", async () => {
    const utm = GRIDS[25832].map(([x, y]) => [x, y]), room = '"note":"' + "x".repeat(1_200_000) + '",';
    const behind = (at: number[][], name: string) => points(at).replace('"properties":{', `"properties":{${room}`).replace(/\}$/, `,"crs":${JSON.stringify(named(name))}}`);
    expect((await imported(behind(utm, "EPSG:25832"))).at[0][0]).toBeCloseTo(GRIDS[25832][0][2], 8);
    await expect(imported(behind(utm, "nonsense"))).rejects.toMatchObject(refused(`its "crs" names a coordinate system Dezfil does not know: "nonsense"${remedy("crs")}`));
  });
  it.each<[string, object, string]>([
    ["a number nobody gave out", { wkid: 999999 }, "999999"],
    ["words", { wkt: "nonsense" }, "nonsense"],
  ])("a spatial reference that cannot be read is said to be so: %s", async (_what, reference, shown) => {
    await expect(imported(query(degrees9, reference))).rejects.toMatchObject(refused(`its "spatialReference" names a coordinate system Dezfil does not know: "${shown}"${remedy("spatialReference")}`));
  });

  it("a crs that is plain text counts far behind the features too, and only for the file itself", async () => {
    const utm = GRIDS[25832].map(([x, y]) => [x, y]), room = '"note":"' + "x".repeat(1_200_000) + '",';
    const behind = (at: number[][], last: string) => points(at).replace('"properties":{', `"properties":{${room}`).replace(/\}$/, `${last}}`);
    for (const crs of ['"EPSG:25832"', '"EPSG:25832" ,"name":"a}\\"b","bbox":[1,2,{"a":"]"}]']) expect((await imported(behind(utm, `,"crs" : ${crs}`))).at[0][0], crs).toBeCloseTo(GRIDS[25832][0][2], 8);
    await expect(imported(behind(utm, ',"crs":"nonsense"'))).rejects.toMatchObject(refused(`its "crs" names a coordinate system Dezfil does not know: "nonsense"${remedy("crs")}`));
    expect((await imported(behind(degrees9, ',"made":{"crs":"EPSG:25832"}'))).at).toEqual(degrees9);
    expect((await imported(behind(degrees9, ',"text":"\\"crs\\":\\"EPSG:25832\\"}"'))).at).toEqual(degrees9);
  });
  const each = (at: number[][], reference: (i: number) => object | null, whole: object = {}) => JSON.stringify({ geometryType: "esriGeometryPoint", ...whole, fields: [{ name: "a", type: "esriFieldTypeInteger", alias: "a" }], features: at.map(([x, y], a) => ({ attributes: { a }, geometry: { x, y, ...(reference(a) ? { spatialReference: reference(a) } : {}) } })) });
  it.each(["25832", "2056"])("an ArcGIS JSON that names EPSG:%s on its shapes alone is read by it", async (epsg) => {
    const grid = GRIDS[epsg].map(([x, y]) => [x, y]), { wkid, wkt } = ARCGIS[epsg];
    for (const reference of [{ wkid }, { wkid, latestWkid: Number(epsg) }, { wkt }]) for (const some of [false, true]) {
      const { at, assumed } = await imported(each(grid, (i) => some && i % 2 ? null : reference));
      expect(assumed).toBe(false);
      GRIDS[epsg].forEach(([, , lon, lat], i) => { expect(at[i][0]).toBeCloseTo(lon, 7); expect(at[i][1]).toBeCloseTo(lat, 7); });
    }
  });
  it("an ArcGIS JSON is read by ArcGIS's own number wherever it stands", async () => {
    const mercator9 = degrees9.map(() => mercator), far = (reference: object) => query(mercator9, {}).replace('"spatialReference":{},', "").replace('"alias":"a"', `"alias":"${"x".repeat(1_200_000)}"`).replace(/\}$/, `,"spatialReference":${JSON.stringify(reference)}}`);
    for (const text of [each(mercator9, () => ({ wkid: 102100 })), far({ wkid: 102100 }), far({ wkid: 102100, latestWkid: 3857 })]) {
      const { at, assumed } = await imported(text);
      expect(assumed).toBe(false);
      expect(at[0][0]).toBeCloseTo(degrees[0], 4);
    }
  });
  it("an ArcGIS JSON whose shapes name another system than the file, or each their own, is said to be so", async () => {
    const inside = (name: string) => refused(`the coordinate system "${name}" is named inside the file, and not for the file as a whole: name it once, in a "spatialReference" at the start of the file`);
    await expect(imported(each(degrees9, () => ({ wkid: 25832 }), { spatialReference: { wkid: 4326 } }))).rejects.toMatchObject(inside("25832"));
    await expect(imported(each(degrees9, (i) => ({ wkid: i ? 25832 : 4326 })))).rejects.toMatchObject(inside("25832"));
    await expect(imported(each(degrees9, () => ({ wkid: 999999 })))).rejects.toMatchObject(refused(`its "spatialReference" names a coordinate system Dezfil does not know: "999999"${remedy("spatialReference")}`));
    // The same system in another word, and a system that names nothing.
    expect((await imported(each(degrees9.map(() => mercator), () => ({ wkid: 102100 }), { spatialReference: { wkid: 102100, latestWkid: 3857 } }))).at[0][0]).toBeCloseTo(degrees[0], 4);
    expect(await imported(each(degrees9, () => ({ wkid: null })))).toEqual({ at: degrees9, assumed: true });
    const column = JSON.stringify({ type: "FeatureCollection", features: degrees9.map((coordinates, a) => ({ type: "Feature", properties: { a, spatialReference: { wkid: 25832 } }, geometry: { type: "Point", coordinates } })) });
    expect(await imported(column)).toEqual({ at: degrees9, assumed: false });
  });
  it("a system named in the shapes and not for the file is said to be so", async () => {
    const utm9 = GRIDS[25832].map(([x, y]) => [x, y]), inside = refused('the coordinate system "EPSG:25832" is named inside the file, and not for the file as a whole: name it once, in a "crs" at the start of the file');
    await expect(imported(points(utm9, {}, { crs: named("EPSG:25832") }))).rejects.toMatchObject(inside);
    await expect(imported(points(utm9, { crs: named("EPSG:4326") }, { crs: named("EPSG:25832") }))).rejects.toMatchObject(inside);
    for (const name of ["EPSG:4326", "WGS_1984", "none"]) expect((await imported(points(degrees9, {}, { crs: named(name) }))).at).toEqual(degrees9);
    for (const [file, shape] of [["EPSG:4326", "urn:ogc:def:crs:OGC:1.3:CRS84"], ["urn:ogc:def:crs:OGC:1.3:CRS84", "EPSG:4326"], ["OGC:CRS84", "EPSG:4979"]]) expect((await imported(points(degrees9, { crs: named(file) }, { crs: named(shape) }))).at, `${file} and ${shape}`).toEqual(degrees9);
  });
  it("a file with more systems than a file has is said to be so", async () => {
    const each = (systems: number) => points(degrees9).replace(/"type":"Point"/g, () => `"type":"Point","crs":${JSON.stringify({ ...named("EPSG:4326"), n: systems-- > 0 ? systems : 0 })}`);
    expect((await imported(each(8))).at).toEqual(degrees9);
    await expect(imported(each(9))).rejects.toMatchObject(refused("it names more than one coordinate system"));
  });
  it("a long file with a system in each row is looked over in one pass", async () => {
    const rows = JSON.stringify({ type: "FeatureCollection", features: Array.from({ length: 30_000 }, (_, a) => ({ type: "Feature", properties: { a, made: { crs: "EPSG:25832" } }, geometry: null })) });
    const file = path.join(dir, "rows.json"), begun = performance.now();
    await writeFile(file, rows);
    expect((await ingestSource(testAccountScope(), file, "rows.json")).tables[0].rowCount).toBe(30_000);
    expect(performance.now() - begun).toBeLessThan(5000);
  });
  it("a column of systems is a column", async () => {
    const catalogue = JSON.stringify({ type: "FeatureCollection", features: degrees9.map((coordinates, a) => ({ type: "Feature", properties: { a, crs: named(`EPSG:${25830 + a}`) }, geometry: { type: "Point", coordinates } })) });
    expect(await imported(catalogue)).toEqual({ at: degrees9, assumed: false });
  });
  it("a text may hold what looks like a system, in single quotes too", async () => {
    const holding = (more: object) => points(degrees9, {}).replaceAll('"properties":{', `"properties":{${JSON.stringify(more).slice(1, -1)},`);
    const meta = { driver: "GeoJSON", text: "it's {'driver': 'GPKG', 'crs': {'init': 'epsg:25832'}, 'count': 5}", "crs'": { type: "link", href: "notes" }, note: "a \\ b \" 'spatialReference' : {'wkid': 1}" };
    expect((await imported(holding(meta))).at).toEqual(degrees9);
    // A long one, over the ends of the pieces a file is read in.
    expect((await imported(holding({ ...meta, note: `${"x".repeat(262_144 * 2 - 400)}'crs': {'init': 'epsg:25832'}\\` }))).at).toEqual(degrees9);
  });
  it("a file with its names in single quotes is looked over with them", async () => {
    const text = points(degrees9, { crs: { type: "link", properties: { href: "notes" } } });
    // The reader takes each line for itself where a file has one feature on each.
    const lines = text.replace(',"features"', `,"note":"\n{'crs':{'type':'link'},'type':'Feature'}\n","features"`).replace('"crs"', "'crs'");
    for (const odd of [lines, lines.replace("\n{", "\\\n{"), text.replace('"crs"', "'crs'"), text.replace('"type":"FeatureCollection"', `'type':"FeatureCollection"`).replace('"crs"', "'crs'"), `/*"*/${text.replace('"crs"', "'crs'")}`]) await expect(imported(odd), odd.slice(0, 80)).rejects.toMatchObject({ code: "malformed_file" });
  });
  it("so is one that holds something else by that name, or a system written out", async () => {
    const holding = (crs: unknown) => JSON.stringify({ type: "FeatureCollection", features: degrees9.map((coordinates, a) => ({ type: "Feature", properties: { a, crs }, geometry: { type: "Point", coordinates } })) });
    for (const crs of [{ type: "cash register", number: 5 }, { type: "GeographicCRS", name: "WGS 84", id: { authority: "EPSG", code: 4326 } }]) expect(await imported(holding(crs)), JSON.stringify(crs)).toEqual({ at: degrees9, assumed: false });
  });
  it.each<[string, string]>([["ArcGIS JSON", query(degrees9, {})], ["ArcGIS JSON with an empty number", query(degrees9, { wkid: null })], ["TopoJSON", topology(degrees9)]])("%s that names none is taken for WGS 84, which is told", async (_kind, text) => {
    expect(await imported(text)).toEqual({ at: degrees9, assumed: true });
  });

  it("takes ArcGIS's own number for Web Mercator for the projection a person gave by EPSG's", async () => {
    remote = Buffer.from(arcgis(mercator));
    await importFromUrl(testAccountScope(), "https://files.example.org/berlin.json");
    await setGeometry(testAccountScope(), "berlin", geometryRevision(getTableByName("berlin")!), { format: "wkb", columns: ["geom"], epsg: 3857 });
    const before = getTableByName("berlin")!;
    for (const reference of [{ wkid: 102100 }, { wkid: 102100, latestWkid: 3857 }]) {
      remote = Buffer.from(arcgis(mercator, reference));
      expect(await refreshTable(testAccountScope(), "berlin")).toMatchObject({ geometryRecord: { crs: { srid: 3857 } } });
    }
    expect(getTableByName("berlin")!.file).not.toBe(before.file);
  });
  it("does not put the projection a person gave over one that the file names later", async () => {
    const url = "https://files.example.org/berlin.json", at = async () => { const { file, geometryColumn } = getTableByName("berlin")!; return withConnection(async (conn) => (await conn.runAndReadAll(`SELECT round(ST_X(g), 3)::DOUBLE, round(ST_Y(g), 3)::DOUBLE FROM (SELECT ${ident(geometryColumn!)} AS g FROM read_parquet(${lit(path.join(dir, "data", file))}))`)).getRows()[0]); };
    remote = Buffer.from(arcgis(utm));
    await importFromUrl(testAccountScope(), url);
    await setGeometry(testAccountScope(), "berlin", geometryRevision(getTableByName("berlin")!), { format: "wkb", columns: ["geom"], epsg: 25833 });
    expect(await at()).toEqual([13.405, 52.52]);
    for (const [reference, named] of [[{ wkid: 102100 }, "EPSG:3857"], [{ wkid: 102100, latestWkid: 3857 }, "EPSG:3857"], [{ wkid: 102001 }, "ESRI:102001"]] as const) {
      remote = Buffer.from(arcgis(mercator, reference));
      await expect(refreshTable(testAccountScope(), "berlin")).rejects.toMatchObject({ code: "geometry_choice_invalid", message: `The fresh source declares ${named}. The saved projection cannot override it.` });
      expect(await at()).toEqual([13.405, 52.52]);
    }
    remote = Buffer.from(arcgis(utm, { wkid: 999999 }));
    await expect(refreshTable(testAccountScope(), "berlin")).rejects.toMatchObject(refused(`its "spatialReference" names a coordinate system Dezfil does not know: "999999"${remedy("spatialReference")}`));
    for (const reference of [undefined, { wkid: 25833 }]) {
      remote = Buffer.from(arcgis(utm, reference));
      await refreshTable(testAccountScope(), "berlin");
      expect(await at()).toEqual([13.405, 52.52]);
    }
  });
  it("takes the projection a person gives where the file names none", async () => {
    await writeFile(path.join(dir, "berlin.json"), arcgis(mercator));
    const [table] = (await ingestSource(testAccountScope(), path.join(dir, "berlin.json"), "berlin.json")).tables;
    await setGeometry(testAccountScope(), table.name, geometryRevision(table), { format: "wkb", columns: ["geom"], epsg: 3857 });
    const { file, geometryColumn } = getTableByName(table.name)!;
    const [[x, y]] = await withConnection(async (conn) => (await conn.runAndReadAll(`SELECT ST_X(g), ST_Y(g) FROM (SELECT ${ident(geometryColumn!)} AS g FROM read_parquet(${lit(path.join(dir, "data", file))}))`)).getRows());
    expect([Number(x).toFixed(4), Number(y).toFixed(4)]).toEqual(["13.4050", "52.5200"]);
  });
});

it("a system comes out of a column's type as it stands there", () => {
  expect([crsFromType("GEOMETRY"), crsFromType("GEOMETRY('EPSG:3857')"), crsFromType("GEOMETRY('LOCAL_CS[\"Carte d''ici\",\n UNIT[\"m\",1]]')")]).toEqual([null, "EPSG:3857", 'LOCAL_CS["Carte d\'ici",\n UNIT["m",1]]']);
});
describe("a system as a Parquet file of the engine's own has it", () => {
  const utm = (between: string, name = "ETRS89 / UTM zone 32N") => [`PROJCRS["${name}"`, 'BASEGEOGCRS["ETRS89",DATUM["European Terrestrial Reference System 1989",ELLIPSOID["GRS 1980",6378137,298.257222101,LENGTHUNIT["metre",1]]]]',
    'CONVERSION["UTM zone 32N",METHOD["Transverse Mercator",ID["EPSG",9807]],PARAMETER["Latitude of natural origin",0,ANGLEUNIT["degree",0.0174532925199433]],PARAMETER["Longitude of natural origin",9,ANGLEUNIT["degree",0.0174532925199433]],PARAMETER["Scale factor at natural origin",0.9996,SCALEUNIT["unity",1]],PARAMETER["False easting",500000,LENGTHUNIT["metre",1]],PARAMETER["False northing",0,LENGTHUNIT["metre",1]]]',
    'CS[Cartesian,2]', 'AXIS["easting",east]', 'AXIS["northing",north]', 'LENGTHUNIT["metre",1]]'].join(`,${between}`);
  it.each<[string, string]>([["on one line", utm("")], ["over several lines", utm("\n    ")], ["over several lines of Windows", utm("\r\n\t")], ["with an apostrophe in its name", utm("", "Carte d'ici")]])("is read %s", async (_how, crs) => {
    const file = path.join(dir, "made.parquet"), [east, north, lon, lat] = GRIDS[25832][0];
    await withConnection((conn) => conn.run(`COPY (SELECT 1 AS a, ST_SetCRS(ST_Point(${east}, ${north}), ${lit(crs)}) AS geom) TO ${lit(file)} (FORMAT PARQUET, GEOPARQUET_VERSION 'NONE')`));
    const { rows } = await stored("utm.parquet", await readFile(file));
    const [, x, y] = /^POINT \((\S+) (\S+)\)$/.exec(String(rows[0].geom))!;
    expect(Number(x)).toBeCloseTo(lon, 8);
    expect(Number(y)).toBeCloseTo(lat, 8);
  });
});

describe("a geometry that cannot be turned to WGS 84 is said to be so", () => {
  /** Three rows in EPSG:25832, the last two far outside of what it covers. */
  const rows = "SELECT * FROM (VALUES (1, 500000, 5700000), (2, 1e8, 1e8), (3, -1e8, 1e8)) AS t(a, x, y)";
  const written = async (name: string, how: string) => withConnection(async (conn) => {
    await conn.run(`COPY (SELECT a::INTEGER AS a, ST_Point(x, y)${how.includes("PARQUET") ? "::GEOMETRY('EPSG:25832')" : ""} AS geom FROM (${rows})) TO ${lit(path.join(dir, name))} (${how})`);
  });
  const shp = async () => {
    await written("far.shp", "FORMAT GDAL, DRIVER 'ESRI Shapefile', SRS 'EPSG:25832'");
    return buildZip(await Promise.all(["shp", "shx", "dbf", "prj"].map(async (end) => ({ name: `far.${end}`, data: await readFile(path.join(dir, `far.${end}`)) }))));
  };
  const geojson = (name: string, at: number[][]) => JSON.stringify({ type: "FeatureCollection", crs: { type: "name", properties: { name } }, features: at.map((coordinates, a) => ({ type: "Feature", properties: { a }, geometry: { type: "Point", coordinates } })) });
  it.each<[string, string, string, () => Promise<string | Buffer> | string]>([
    ["GeoJSON", "far.geojson", "geojson: 2 geometries", () => geojson("EPSG:25832", [[500000, 5700000], [1e8, 1e8], [-1e8, 1e8]])],
    ["Shapefile", "far.zip", 'shapefile: 2 geometries of "far"', shp],
    ["GeoPackage", "far.gpkg", 'geopackage: 2 geometries of "far"', async () => {
      await written("made.gpkg", "FORMAT GDAL, DRIVER 'GPKG', LAYER_NAME 'far', SRS 'EPSG:25832', LAYER_CREATION_OPTIONS 'SPATIAL_INDEX=NO'");
      const db = new Database(path.join(dir, "made.gpkg")); db.exec("UPDATE far SET fid = fid + 100"); db.close();
      return readFile(path.join(dir, "made.gpkg"));
    }],
    ["GeoParquet", "far.parquet", "geoparquet: 2 geometries", async () => { await written("made.parquet", "FORMAT PARQUET"); return readFile(path.join(dir, "made.parquet")); }],
  ])("%s", async (_kind, name, says, make) => {
    await expect(stored(name, await make())).rejects.toMatchObject({ code: "malformed_file", status: 422, message: `The file could not be read as ${says} cannot be turned to WGS 84, the first in row ${says.startsWith("geopackage") ? 102 : 2}: correct or remove what is wrong there, or check the coordinate system the file names` });
    expect(await readdir(path.join(dir, "data", "tables")).catch(() => [])).toEqual([]);
  });
  it("one geometry, and a corner of a line", async () => {
    await expect(stored("far.geojson", geojson("EPSG:25832", [[500000, 5700000], [1e8, 1e8]]))).rejects.toThrow("geojson: 1 geometry cannot be turned to WGS 84, the first in row 2");
    const line = geojson("EPSG:25832", []).replace('"features":[]', '"features":[{"type":"Feature","properties":{"a":1},"geometry":{"type":"LineString","coordinates":[[500000,5700000],[1e8,1e8],[500100,5700000]]}}]');
    await expect(stored("far.geojson", line)).rejects.toThrow("geojson: 1 geometry cannot be turned to WGS 84, the first in row 1");
  });
  it("a system that needs a grid, but not one that can do without it", async () => {
    const own = (grid: string) => `GEOGCS["own",DATUM["own",SPHEROID["International 1924",6378388,297],EXTENSION["PROJ4_GRIDS","${grid}"]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]`;
    for (const named of ["BETA2007.gsb", "BETA2007.gsb,null", "@ntv2_0.gsb,BETA2007.gsb"]) await expect(stored("far.geojson", geojson(own(named), [[13, 52], [14, 52]])), named).rejects.toThrow('geojson: its coordinate system needs the grid "BETA2007.gsb", and Dezfil has no file of it: save the data in WGS 84 first');
    for (const named of ["@BETA2007.gsb", "@ntv2_0.gsb,@BETA2007.gsb"]) expect((await stored(`near-${named.length}.geojson`, geojson(own(named), [[13, 52], [14, 52]]))).rows, named).toMatchObject([{ geom: "POINT (13 52)" }, { geom: "POINT (14 52)" }]);
  });
  it("a file with rows that have no geometry is read", async () => {
    const some = geojson("EPSG:25832", [[500000, 5700000]]).replace(/\]\}$/, ',{"type":"Feature","properties":{"a":2},"geometry":null}]}');
    expect((await stored("some.geojson", some)).rows).toHaveLength(2);
  });
  it("a file with a projection and no geometry is read, and a layer of that sort beside a full one", async () => {
    const none = geojson("EPSG:25832", []);
    expect((await stored("none.geojson", none)).rows).toEqual([]);
    expect((await stored("nulls.geojson", none.replace("[]", '[{"type":"Feature","properties":{"a":1},"geometry":null}]'))).rows).toMatchObject([{ geom: null }]);
    const file = path.join(dir, "layers.gpkg");
    buildGpkg(file, [{ name: "empty", kind: "points", rows: [] }, { name: "full", kind: "points", rows: [[500000, 5700000, "a"]] }, { name: "nulls", kind: "points", rows: [[0, 0, "a"], [0, 0, "b"]] }]);
    const db = new Database(file);
    db.exec(`INSERT INTO gpkg_spatial_ref_sys VALUES ('ETRS89 / UTM zone 32N', 25832, 'EPSG', 25832, 'undefined', NULL);
      UPDATE gpkg_contents SET srs_id = 25832; UPDATE gpkg_geometry_columns SET srs_id = 25832; UPDATE nulls SET geom = NULL`);
    db.close();
    const { tables } = await ingestSource(testAccountScope(), file, "layers.gpkg");
    expect(Object.fromEntries(tables.map(({ sourceParams, rowCount }) => [sourceParams!.layer, rowCount]))).toEqual({ empty: 0, full: 1, nulls: 2 });
  });
});

describe("a Shapefile", () => {
  /** A dBase table: text, whole number, number, yes or no, date. */
  function dbf(rows: string[][], last = "Größe &", as: "utf8" | "latin1" = "utf8", language = 0, width = 20): Buffer {
    const fields: [string, string, number, number][] = [["name", "C", width, 0], ["whole", "N", 9, 0], ["real", "N", 12, 3], ["yes", "L", 1, 0], ["day", "D", 8, 0], [last, "D", 8, 0]];
    const head = Buffer.alloc(32 + 32 * fields.length + 1), size = 1 + fields.reduce((sum, f) => sum + f[2], 0);
    head[0] = 3; head[29] = language; head.writeUInt32LE(rows.length, 4); head.writeUInt16LE(head.length, 8); head.writeUInt16LE(size, 10); head[head.length - 1] = 13;
    fields.forEach(([name, kind, length, decimals], i) => { head.write(name, 32 + 32 * i, as); head.write(kind, 43 + 32 * i); head[48 + 32 * i] = length; head[49 + 32 * i] = decimals; });
    return Buffer.concat([head, ...rows.map((row) => Buffer.concat([Buffer.from(" "), ...row.map((value, i) => { const cell = Buffer.alloc(fields[i][2], " "); cell.write(value, as); return cell; })])), Buffer.from([26])]);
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

  it("is stored value for value as far as its table and its shapes go, and with nothing in the place of the rest", async () => {
    const shapes = ["POLYGON Z ((0 0 1, 3 3 2, 3 0 3, 0 0 1))", "POLYGON Z ((0 0 1, 1 1 1, 1 0 1, 0 0 1))"], file = path.join(dir, "Orte.shp"), table = [["Straße", "1", "1.500", "T", "18500101", "19691231"], ["b", "-2", "-0.250", "F", "19691231", "19700101"]];
    const full = [{ name: "Straße", whole: "1", real: "1.5", yes: "T", day: day[0], last: day[1] }, { name: "b", whole: "-2", real: "-0.25", yes: "F", day: day[1], last: day[2] }], none = { name: null, whole: null, real: null, yes: null, day: null, last: null };
    for (const [some, rows, given] of [[shapes, table.slice(0, 1), [full[0], none]], [shapes.slice(0, 1), table, full]] as const) {
      await withConnection((conn) => conn.run(`COPY (SELECT ST_GeomFromText(unnest([${some.map(lit).join(", ")}])) AS geom, 1 AS id) TO ${lit(file)} (FORMAT GDAL, DRIVER 'ESRI Shapefile', SRS 'EPSG:4326')`));
      const made = await stored("values.zip", buildZip([...["shp", "shx", "prj"].map((end) => ({ name: `Orte.${end}`, data: readFileSync(file.replace(/shp$/, end)) })), { name: "Orte.dbf", data: dbf([...rows], "last") }]));
      expect(made.types).toMatchObject({ name: "VARCHAR", whole: "INTEGER", real: "DOUBLE", yes: "VARCHAR", day: "DATE", last: "DATE", geom: "GEOMETRY('EPSG:4326')" });
      expect(made.rows).toEqual(given.map((row, i) => ({ OGC_FID: String(i), ...row, geom: some[i] ?? null })));
    }
  });

  it.each(["ogc_fid", "OGC_FID"])("is stored value for value with a column %s of its own", async (name) => {
    const file = path.join(dir, "roads.shp"), rows = [["Straße", "70", "", "T", "18500101", "19691231"], ["b", "-2", "", "F", "19691231", ""], ["c", "", "", "T", "", "18991231"]];
    await withConnection((conn) => conn.run(`COPY (SELECT ST_Point(i, 2) AS geom, 1 AS id FROM range(3) t(i)) TO ${lit(file)} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
    const as = (table: Buffer) => stored("roads.zip", buildZip([...["shp", "shx"].map((end) => ({ name: `roads.${end}`, data: readFileSync(file.replace(/shp$/, end)) })), { name: "roads.dbf", data: table }]));
    const number = dbf(rows, "last");
    number.write(name, number.indexOf("whole"));
    expect((await as(number)).rows).toEqual([["Straße", "70", "T", day[0], day[1]], ["b", "-2", "F", day[1], null], ["c", null, "T", null, "1899-12-31"]].map(([a, n, yes, on, last], i) => ({ name: a, [name]: n, real: null, yes, day: on, last, geom: `POINT (${i} 2)` })));
    const date = await as(dbf(rows, name));
    expect(date.types).toMatchObject({ [name]: "DATE" });
    expect(date.rows.map((row) => [row.whole, row[name]])).toEqual([["70", day[1]], ["-2", null], [null, "1899-12-31"]]);
  });

  /** A Shapefile of one point with this table, and what names its encoding. */
  async function pointWith(table: Buffer, cpg: string | null = null): Promise<Buffer> {
    const file = path.join(dir, "days.shp");
    await withConnection((conn) => conn.run(`COPY (SELECT ST_Point(1, 2) AS geom, 1 AS id) TO ${lit(file)} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
    const members = await Promise.all(["shp", "shx"].map(async (end) => ({ name: `days.${end}`, data: await readFile(file.replace(/shp$/, end)) })));
    return buildZip([...members, { name: "days.dbf", data: table }, ...(cpg === null ? [] : [{ name: "days.CPG", data: cpg }])]);
  }

  // The bytes of the file, each written as the sign of its number.
  it.each([
    ["Windows in its .cpg", "1252", 0, "Stra\xdfe \x96 5 \x80", "Gr\xf6\xdfe", "Straße – 5 €", "Größe"],
    ["Windows in other words", "ANSI 1251", 0, "\xcc\xee\xf1\xea\xe2\xe0", "\xc4\xe0\xf2\xe0", "Москва", "Дата"],
    ["Windows in its head", null, 0xc8, "\xa3\xf3d\x9f", "\x8cr\xf3d", "Łódź", "Śród"],
    ["Windows in its head, as ArcGIS writes it", null, 0x57, "caf\xe9 \x93a\x94", "\xc9t\xe9", "café “a”", "Été"],
    ["ISO in its .cpg, which goes before the head", "ISO 8859-15", 0xc9, "\xa4 \xbd", "\xa8", "€ œ", "š"],
    ["DOS in its head", null, 2, "Stra\xe1e \x9b", "Gr\x94\xe1e", "Straße ø", "Größe"],
    ["the first page of DOS", "OEM 437", 0, "Stra\xe1e \x9b", "Gr\x94\xe1e", "Straße ¢", "Größe"],
    ["none by a word", "System", 0, "Stra\xdfe", "Gr\xf6\xdfe", "Straße", "Größe"],
    ["no encoding, and is no UTF-8", null, 0, "Stra\xdfe", "Gr\xf6\xdfe", "Straße", "Größe"],
    ["no encoding, and is UTF-8", null, 0, "Stra\xc3\x9fe", "Gr\xc3\xb6\xc3\x9fe", "Straße", "Größe"],
    ["ISO 8859-1 as ArcGIS writes it", "88591", 0, "caf\xe9 \x93a\x94", "\xc9t\xe9", "café “a”", "Été"],
    ["ISO 8859-1 by a word", "Latin-1", 0, "Stra\xdfe", "Gr\xf6\xdfe", "Straße", "Größe"],
    ...([["Windows in its .cpg", "1252", 0], ["ISO in its .cpg", "ISO-8859-1", 0], ["DOS in its .cpg", "OEM 850", 0], ["a page that is not read", "KOI8-R", 0], ["Windows in its head", null, 3], ["ISO in its head", null, 0x57], ["a number nobody knows in its head", null, 9]] as const)
      .map(([what, cpg, language]): [string, string | null, number, string, string, string, string] => [`${what}, and is UTF-8`, cpg, language, "Stra\xc3\x9fe", "Gr\xc3\xb6\xc3\x9fe", "Straße", "Größe"]),
    ["UTF-8 in its .cpg", "UTF-8", 3, "Stra\xc3\x9fe", "Gr\xc3\xb6\xc3\x9fe", "Straße", "Größe"],
  ])("has its text and the names of its columns in their own signs where it names %s", async (_what, cpg, language, name, column, text, title) => {
    const { types, rows } = await stored("days.zip", await pointWith(dbf([[name, "1", "1", "T", "18500101", "19691231"]], column, "latin1", language), cpg));
    expect(types).toMatchObject({ name: "VARCHAR", [title]: "DATE" });
    expect(rows).toEqual([{ OGC_FID: "0", name: text, whole: "1", real: "1.0", yes: "T", day: day[0], [title]: day[1], geom: "POINT (1 2)" }]);
  });

  // What Python's codecs make of the bytes from 128 on, each by its number in Unicode.
  it.each([
    ["437", "c7 fc e9 e2 e4 e0 e5 e7 ea eb e8 ef ee ec c4 c5 c9 e6 c6 f4 f6 f2 fb f9 ff d6 dc a2 a3 a5 20a7 192 e1 ed f3 fa f1 d1 aa ba bf 2310 ac bd bc a1 ab bb 2591 2592 2593 2502 2524 2561 2562 2556 2555 2563 2551 2557 255d 255c 255b 2510 2514 2534 252c 251c 2500 253c 255e 255f 255a 2554 2569 2566 2560 2550 256c 2567 2568 2564 2565 2559 2558 2552 2553 256b 256a 2518 250c 2588 2584 258c 2590 2580 3b1 df 393 3c0 3a3 3c3 b5 3c4 3a6 398 3a9 3b4 221e 3c6 3b5 2229 2261 b1 2265 2264 2320 2321 f7 2248 b0 2219 b7 221a 207f b2 25a0 a0"],
    ["850", "c7 fc e9 e2 e4 e0 e5 e7 ea eb e8 ef ee ec c4 c5 c9 e6 c6 f4 f6 f2 fb f9 ff d6 dc f8 a3 d8 d7 192 e1 ed f3 fa f1 d1 aa ba bf ae ac bd bc a1 ab bb 2591 2592 2593 2502 2524 c1 c2 c0 a9 2563 2551 2557 255d a2 a5 2510 2514 2534 252c 251c 2500 253c e3 c3 255a 2554 2569 2566 2560 2550 256c a4 f0 d0 ca cb c8 131 cd ce cf 2518 250c 2588 2584 a6 cc 2580 d3 df d4 d2 f5 d5 b5 fe de da db d9 fd dd af b4 ad b1 2017 be b6 a7 f7 b8 b0 a8 b7 b9 b3 b2 25a0 a0"],
    ["852", "c7 fc e9 e2 e4 16f 107 e7 142 eb 150 151 ee 179 c4 106 c9 139 13a f4 f6 13d 13e 15a 15b d6 dc 164 165 141 d7 10d e1 ed f3 fa 104 105 17d 17e 118 119 ac 17a 10c 15f ab bb 2591 2592 2593 2502 2524 c1 c2 11a 15e 2563 2551 2557 255d 17b 17c 2510 2514 2534 252c 251c 2500 253c 102 103 255a 2554 2569 2566 2560 2550 256c a4 111 110 10e cb 10f 147 cd ce 11b 2518 250c 2588 2584 162 16e 2580 d3 df d4 143 144 148 160 161 154 da 155 170 fd dd 163 b4 ad 2dd 2db 2c7 2d8 a7 f7 b8 b0 a8 2d9 171 158 159 25a0 a0"],
  ])("in page %s of DOS has every sign in its place", async (page, numbers) => {
    const signs = numbers.split(" ").map((number) => String.fromCodePoint(parseInt(number, 16))), bytes = String.fromCharCode(...signs.map((_, i) => 128 + i));
    expect((await stored("days.zip", await pointWith(dbf([[`${bytes}.`, "1", "1", "T", "", ""]], "last", "latin1", 0, 129), page))).rows).toMatchObject([{ name: `${signs.join("")}.` }]);
  });

  const unread = (page: string) => `its text is in a code page Dezfil does not read, ${page}: save the file with UTF-8`;
  it.each<[string | null, number, string, string]>([
    ...["936", "Shift_JIS", "Big5", "EUC-KR", "GB2312", "KOI8-R", "MACINTOSH", "windows-31j", "UTF-16", "ISO 8859-12"].map((cpg): [string, number, string, string] => [cpg, 0, "\xb1\xb1", unread(`"${cpg}"`)]),
    [null, 0x13, "\xb1\xb1", unread("932")], ["System", 0x68, "\xb1\xb1", unread("895")], [null, 9, "\xb1\xb1", unread("number 9 in its table")],
    ["UTF-8", 0, "Stra\xdfe", "its text is not all in UTF-8, and it names no other encoding"],
  ])("with text that cannot be read is refused: %s, number %s", async (cpg, language, name, why) => {
    await expect(stored("days.zip", await pointWith(dbf([[name, "1", "1", "T", "", ""]], "last", "latin1", language), cpg))).rejects.toMatchObject({ code: "malformed_file", message: `The file could not be read as shapefile: ${why}` });
  });

  it("is asked for no more of its .cpg than a page's name needs", async () => {
    // 3 GB of nothing, which take no room on the disk, and more than can be read at once.
    writeFileSync(path.join(dir, "long.dbf"), dbf([["Stra\xdfe", "1", "1", "T", "", ""]], "last", "latin1", 0));
    writeFileSync(path.join(dir, "long.cpg"), "1252");
    truncateSync(path.join(dir, "long.cpg"), 3 * 2 ** 30);
    expect((await pageOf(path.join(dir, "long.shp")))?.sign("Stra\xdfe \x80")).toBe("Straße €");
  });

  it.each<[string, string | null, number]>([["Windows", "1252", 0], ["ISO", null, 0x57], ["none", null, 0]])("in UTF-8 keeps its signs at a refresh, where it names %s", async (_page, cpg, language) => {
    const made = (name: string) => pointWith(dbf([[name, "1", "1", "T", "18500101", "19691231"]], "Größe", "utf8", language), cpg);
    remote = await made("Straße");
    const [table] = (await importFromUrl(testAccountScope(), "https://fixture.test/days.zip")).tables;
    const now = () => withConnection(async (conn) => (await conn.runAndReadAll(`SELECT name, "Größe"::VARCHAR AS size FROM read_parquet(${lit(path.join(dir, "data", getTableByName(table.name)!.file))})`)).getRowObjectsJson());
    expect(await now()).toEqual([{ name: "Straße", size: day[1] }]);
    remote = await made("Gäßchen");
    await refreshTable(testAccountScope(), table.name);
    expect(await now()).toEqual([{ name: "Gäßchen", size: day[1] }]);
  });

  it("goes by the rows that count for its encoding, and not by a deleted one or what stands behind them", async () => {
    const table = dbf([["Stra\xc3\x9fe", "1", "1", "T", "", ""], ["Stra\xdfe", "2", "1", "T", "", ""], ["Stra\xdfe", "3", "1", "T", "", ""]], "last", "latin1"), start = table.readUInt16LE(8), size = table.readUInt16LE(10);
    table[start + size] = 0x2a; table.writeUInt32LE(2, 4);
    expect((await stored("days.zip", await pointWith(table))).rows).toMatchObject([{ name: "Straße", whole: "1" }]);
  });

  it("is refused where one of its texts is not UTF-8 as the others are, and it names no encoding", async () => {
    const table = dbf(["Stra\xc3\x9fe", "K\xc3\xb6ln", "Gr\xf6\xdfe"].map((name) => [name, "1", "1", "T", "", ""]), "last", "latin1");
    await expect(stored("days.zip", await pointWith(table))).rejects.toMatchObject({ code: "malformed_file", message: "The file could not be read as shapefile: its text is not all in UTF-8, and it names no other encoding" });
  });

  // A column holds 20 bytes, and a column's name 10.
  it.each([
    ["two bytes", "\xc3"], ["three bytes, after the first", "\xe2"], ["three bytes, after the second", "\xe2\x82"], ["four bytes, before the last", "\xf0\x9f\x98"],
  ])("in UTF-8 whose texts end in the middle of a sign keeps every row, and each text up to there: a sign of %s", async (_what, cut) => {
    const full = `Stra\xc3\x9fe ${"x".repeat(20)}`.slice(0, 20 - cut.length) + cut, kept = `Straße ${"x".repeat(20)}`.slice(0, 19 - cut.length);
    for (const cpg of [null, "UTF-8", "1252"]) for (const [column, title] of [["Gr\xc3\xb6\xc3\x9fe", "Größe"], [`Gr\xc3\xb6\xc3\x9fenxxx`.slice(0, 10 - cut.length) + cut, "Größenxxx".slice(0, 8 - cut.length)]]) {
      const { types, rows } = await stored("days.zip", await pointWith(dbf([[full, "1", "1", "T", "18500101", "19691231"]], column, "latin1"), cpg));
      expect(types).toMatchObject({ [title]: "DATE" });
      expect(rows).toEqual([{ OGC_FID: "0", name: kept, whole: "1", real: "1.0", yes: "T", day: day[0], [title]: day[1], geom: "POINT (1 2)" }]);
    }
  });

  it("in UTF-8 keeps every row of a long table whose texts end in the middle of a sign", async () => {
    const names = Array.from({ length: 5000 }, (_, i) => i % 3 ? `Stra\xc3\x9fe ${String(i).padStart(11, "0")}${i % 3 === 1 ? "\xc3" : "."}` : "plain"), table = dbf(names.map((name, i) => [name, String(i), "1", "T", "", ""]), "last", "latin1");
    const file = path.join(dir, "days.shp");
    await withConnection((conn) => conn.run(`COPY (SELECT ST_Point(i % 180, 2) AS geom, 1 AS id FROM range(5000) t(i)) TO ${lit(file)} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
    const { rows } = await stored("days.zip", buildZip([...["shp", "shx"].map((end) => ({ name: `days.${end}`, data: readFileSync(file.replace(/shp$/, end)) })), { name: "days.dbf", data: table }]));
    expect(rows.map(({ name, whole }) => [name, whole])).toEqual(names.map((name, i) => [Buffer.from(name.replace(/\xc3$/, ""), "latin1").toString(), String(i)]));
  });

  it("whose texts end in the middle of a sign is read in UTF-8 only where something says it is that", async () => {
    const full = `${"x".repeat(19)}\xe9`, one = async (name: string, cpg: string | null) => (await stored("days.zip", await pointWith(dbf([[name, "1", "1", "T", "", ""]], "last", "latin1"), cpg))).rows[0].name;
    expect(await one(full, null)).toBe(`${"x".repeat(19)}é`);
    expect(await one(full, "1252")).toBe(`${"x".repeat(19)}é`);
    expect(await one(full, "UTF-8")).toBe("x".repeat(19));
    // Its end is not the column's.
    await expect(one("x\xe9", "UTF-8")).rejects.toThrow("its text is not all in UTF-8, and it names no other encoding");
  });

  it("with a date column that has no name is refused", async () => {
    await expect(stored("days.zip", await pointWith(dbf([["a", "1", "1", "T", "18500101", "19691231"]], "")))).rejects.toThrow(/^The file could not be read as shapefile: its dates cannot be read$/);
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

  it("with a layer that names no system keeps it, its places as they stand, and the other layers", async () => {
    // By its standard, -1 and 0 stand for places on a plane and in degrees in a system nobody has named.
    const layers = [["known", 4326, false], ["plane", -1, true], ["degrees", 0, true], ["nowhere", 77, true]] as const, file = path.join(dir, "made.gpkg");
    const made = () => {
      rmSync(file, { force: true });
      buildGpkg(file, layers.map(([name]) => ({ name, kind: "points", rows: [[13.405, 52.52, name], [7, 51, "b"]] })));
      const db = new Database(file);
      try { for (const [name, id] of layers) for (const table of ["gpkg_contents", "gpkg_geometry_columns"]) db.prepare(`UPDATE ${table} SET srs_id = ? WHERE table_name = ?`).run(id, name); } finally { db.close(); }
      return readFileSync(file);
    };
    remote = made();
    const { tables } = await importFromUrl(testAccountScope(), "https://fixture.test/made.gpkg");
    expect(tables.map(({ sourceParams, crsAssumed }) => [sourceParams!.layer, crsAssumed])).toEqual(layers.map(([name, , assumed]) => [name, assumed]));
    const at = (name: string) => withConnection(async (conn) => (await conn.runAndReadAll(`SELECT typeof(g), ST_X(g), ST_Y(g), name FROM (SELECT ${ident(getTableByName(name)!.geometryColumn!)} AS g, name FROM read_parquet(${lit(path.join(dir, "data", getTableByName(name)!.file))}))`)).getRows());
    for (const { name, sourceParams } of tables) {
      const rows = await at(name);
      expect(rows.map(([, ...values]) => values)).toEqual([[13.405, 52.52, sourceParams!.layer], [7, 51, "b"]]);
      expect(rows.every(([type]) => isCanonicalEquivalent(String(type)))).toBe(true);
    }
    // The system that a person chooses then counts, now and at a refresh.
    const plane = tables[1].name;
    await setGeometry(testAccountScope(), plane, geometryRevision(getTableByName(plane)!), { format: "wkb", columns: ["geom"], epsg: 3857 });
    const turned = await at(plane);
    expect(turned[0][1]).toBeCloseTo(0.0001204, 7);
    await refreshTable(testAccountScope(), plane);
    expect(await at(plane)).toEqual(turned);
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

  // The reader's name for a number it makes up itself.
  const table = (columns: string, as: string) => `CREATE TABLE kept (${columns}); INSERT INTO kept SELECT ${as} FROM harbours; DROP TABLE harbours; ALTER TABLE kept RENAME TO harbours`;
  it.each([
    ["a view's row number", view("fid AS OGC_FID, geom, name, written, day")],
    ["a view's row number, written small and last", view("geom, name, written, day, fid AS ogc_fid")],
    ["a number in a table without row numbers", table("geom BLOB, name TEXT, written TEXT, day DATE, OGC_FID INTEGER", "geom, name, written, day, fid")],
    ["a number in a table with names for its rows", table("name TEXT PRIMARY KEY, ogc_fid INTEGER, geom BLOB, written TEXT, day DATE", "name, fid, geom, written, day")],
  ])("is stored value for value with a column OGC_FID: %s", async (_what, change) => {
    const { types, rows } = await stored("numbered.gpkg", indexed(change)), name = /ogc_fid/i.exec(change)![0];
    expect(types).toEqual({ [name]: "BIGINT", name: "VARCHAR", written: "VARCHAR", day: "DATE", geom: "GEOMETRY('EPSG:4326')" });
    expect(rows).toEqual(Array.from({ length: 50 }, (_, i) => { const day = new Date(Date.UTC(2020, 1, 29 - i)).toISOString().slice(0, 10); return { [name]: String(i + 1), name: `harbour ${i}`, written: day, day, geom: `POINT (${i} 1)` }; }));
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

describe("text that is not UTF-8 is refused, and the column named", () => {
  /** Text in a file, its bytes each written as the sign of their number. */
  const collection = (value: string) => Buffer.from(`{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"n":1,"day":"1969-12-31","road":"a"},"geometry":null},{"type":"Feature","properties":{"n":2,"day":"1969-12-31","road":${value}},"geometry":{"type":"Point","coordinates":[1,2]}}]}`, "latin1");
  const why = (kind: string, row = "", what = "save the file in that encoding") => ({ code: "malformed_file", status: 422, message: `The file could not be read as ${kind}: its column "road" holds text that is not UTF-8${row}: ${what}` });
  const geopackage = (value: Buffer) => {
    const file = path.join(dir, "made.gpkg");
    buildGpkg(file, [{ name: "roads", kind: "points", rows: Array.from({ length: 2000 }, (_, i) => [1, 2, `road ${i}`]) }]);
    const db = new Database(file);
    try { db.exec(`ALTER TABLE roads ADD COLUMN road TEXT; ALTER TABLE roads ADD COLUMN day DATE; UPDATE roads SET road = name, day = '1969-12-31'`); db.prepare("UPDATE roads SET road = CAST(? AS TEXT) WHERE fid = 1204").run(value); } finally { db.close(); }
    return readFileSync(file);
  };
  it.each<[string, string, Buffer]>([
    ["a GeoJSON in Latin-1", "a.geojson", collection('"Stra\xdfe"')],
    ["one text of a list", "a.geojson", Buffer.from('{"type":"Feature","properties":{"road":["a","Stra\xdfe"]},"geometry":null}', "latin1")],
    ["an object", "a.geojson", collection('{"a":{"b":"Stra\xdfe"}}')],
    ["a sign cut in the middle", "a.geojson", collection('"Gr\xc3\xb6\xc3"')],
    ["a feature on each line", "a.geojson", Buffer.from('{"type":"Feature","properties":{"road":"a"},"geometry":null}\n{"type":"Feature","properties":{"road":"Stra\xdfe"},"geometry":null}', "latin1")],
    ["TopoJSON", "a.json", Buffer.from('{"type":"Topology","arcs":[],"objects":{"x":{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[1,2],"properties":{"road":"Stra\xdfe"}}]}}}', "latin1")],
    ["the JSON of ArcGIS", "a.json", Buffer.from('{"geometryType":"esriGeometryPoint","spatialReference":{"wkid":4326},"fields":[{"name":"road","type":"esriFieldTypeString"}],"features":[{"attributes":{"road":"Stra\xdfe"},"geometry":{"x":1,"y":2}}]}', "latin1")],
  ])("%s", async (_what, name, content) => {
    await expect(stored(name, content)).rejects.toMatchObject(why("geojson"));
    expect(await readdir(path.join(dir, "data", "tables")).catch(() => [])).toEqual([]);
  });
  it("a GeoPackage, with the row", async () => {
    await expect(stored("a.gpkg", geopackage(Buffer.from("Stra\xdfe", "latin1")))).rejects.toMatchObject(why("geopackage", ", in row 1,204", "correct it there"));
    expect(await readdir(path.join(dir, "data", "tables")).catch(() => [])).toEqual([]);
  });
  it("and every sign of UTF-8 is kept", async () => {
    const odd = "ß€漢😀 \ufffd \u0301 \u200b\u00a0";
    for (const value of [odd, [odd, ""], { [odd]: [odd] }]) expect((await stored("a.geojson", JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { road: value }, geometry: null }] }))).rows[0].road).toBe(typeof value === "string" ? odd : Array.isArray(value) ? `[${odd}, '']` : `{ "${odd}": [ "${odd}" ] }`);
    expect((await stored("a.gpkg", geopackage(Buffer.from(odd)))).rows[1203].road).toBe(odd);
  });
  it("and a refresh leaves the dataset as it was", async () => {
    remote = collection('"Stra\xc3\x9fe"');
    const [table] = (await importFromUrl(testAccountScope(), "https://fixture.test/roads.geojson")).tables;
    remote = collection('"Stra\xdfe"');
    await expect(refreshTable(testAccountScope(), table.name)).rejects.toMatchObject(why("geojson"));
    expect(getTableByName(table.name)).toEqual(table);
  });
});

it("dates are refused where the file gives another number of rows for them", async () => {
  const file = path.join(dir, "days.geojson"), features = day.map((d) => ({ type: "Feature", properties: { day: d }, geometry: null }));
  await writeFile(file, JSON.stringify({ type: "FeatureCollection", features }));
  await withTrustedOperation({ kind: "import", name: "test import" }, () => withConnection(async (conn) => {
    const { from } = await fileRelation(conn, "geojson", file), dates = /read_parquet\('(.+?)'\)/.exec(from)![1];
    // No copy is made for them.
    expect(await readdir(path.dirname(dates))).toEqual(["dates.parquet"]);
    const days = async () => (await conn.runAndReadAll(`SELECT day::VARCHAR FROM ${from}`)).getRowsJson().flat();
    expect(await days()).toEqual(day);
    await conn.run(`CREATE TEMP TABLE kept AS SELECT * FROM read_parquet(${lit(dates)})`);
    for (const rows of ["LIMIT 3", "UNION ALL SELECT true, DATE '2000-01-01', false"]) {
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
