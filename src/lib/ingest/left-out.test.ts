import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGpkg } from "../../../test-support/gpkg";
import { buildZip } from "../../../test-support/zip";
import { withConnection } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestSource, toIngestResponse } from "./gdal-formats";
import { kmlCounter } from "./kml-count";
import { lit } from "./sql";
import { topologyOf } from "./topology-count";

/** What a dataset lacks of its file is said by the import, for every kind. */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "left-out-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

async function answerOf(name: string, content?: string | Buffer) {
  if (content !== undefined) await writeFile(path.join(dir, name), content);
  return ingestSource(testAccountScope(), path.join(dir, name), name);
}
const saidOf = async (name: string, content?: string | Buffer) => (await answerOf(name, content)).skipped;
const lacking = (layer: string, reason: string) => ({ layer, imported: true, reason });

const point = (a: number, coordinates: unknown = [9, 50 + a]) => ({ type: "Point", properties: { a }, coordinates });
const collection = (features: object[]) => JSON.stringify({ type: "FeatureCollection", features });
const feature = (geometry: object | null, properties: object = { a: 1 }) => ({ type: "Feature", properties, geometry });
const at = { type: "Point", coordinates: [9, 50] };

describe("rows without a geometry are counted", () => {
  it.each<[string, () => Promise<string | Buffer> | string, string]>([
    ["p.geojson", () => collection([feature(at), feature(null), feature({ type: "Point", coordinates: ["a", 2] })]), "2 of 3 rows have no geometry"],
    ["none.geojson", () => collection([feature(null), feature(null)]), "none of its 2 rows has a geometry"],
    ["c.csv", () => "a,lon,lat\n1,9,50\n2,,\n3,9,51\n", "1 of 3 rows has no geometry"],
    ["w.csv", () => 'a,wkt\n1,POINT(9 50)\n2,\n3,"POINT 9 51)"\n4,POINT(9 52)\n', "2 of 4 rows have no geometry"],
    ["g.parquet", async () => {
      const file = path.join(dir, "made.parquet");
      await withConnection((conn) => conn.run(`COPY (SELECT a, CASE WHEN a > 1 THEN ST_Point(9, 50) END AS geom FROM range(1500) t(a)) TO ${lit(file)} (FORMAT PARQUET)`));
      return readFileSync(file);
    }, "2 of 1,500 rows have no geometry"],
  ])("%s", async (name, content, reason) => {
    expect(await saidOf(name, await content())).toEqual([lacking(name, reason)]);
  });
  it("in a database view too, where one cannot be read", async () => {
    const file = path.join(dir, "v.gpkg");
    buildGpkg(file, [{ name: "places", kind: "points", rows: [[9, 50, "a"], [9, 51, "b"]] }]);
    const db = new Database(file);
    db.exec(`CREATE VIEW seen AS SELECT fid, CASE WHEN fid = 1 THEN x'4750' ELSE geom END AS geom, name FROM places;
      INSERT INTO gpkg_contents (table_name, data_type, identifier, srs_id) VALUES ('seen', 'features', 'seen', 4326);
      INSERT INTO gpkg_geometry_columns VALUES ('seen', 'geom', 'POINT', 4326, 0, 0);`);
    db.close();
    expect(await saidOf("v.gpkg")).toEqual([lacking("seen", "1 of 2 rows has no geometry")]);
  });
  it("once, where a Shapefile's shapes end before its table does", async () => {
    await withConnection((conn) => conn.run(`COPY (SELECT a::INTEGER AS a, CASE WHEN a <> 1 THEN ST_Point(9, 50 + a) END AS geom FROM range(4) t(a)) TO ${lit(path.join(dir, "n.shp"))} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
    const part = (end: string) => readFileSync(path.join(dir, `n.${end}`));
    const zipped = (shx: Buffer) => buildZip([{ name: "n.shp", data: part("shp") }, { name: "n.shx", data: shx }, { name: "n.dbf", data: part("dbf") }]);
    expect(await saidOf("n.zip", zipped(part("shx")))).toEqual([lacking("n", "1 of 4 rows has no geometry")]);
    // The index without its last place, and its head says so.
    const short = Buffer.from(part("shx").subarray(0, -8));
    short.writeUInt32BE(short.length / 2, 24);
    expect(await saidOf("m.zip", zipped(short))).toEqual([lacking("n.shp", "it has 3 shapes for 4 rows: 1 row came without a geometry"), lacking("n", "2 of 4 rows have no geometry")]);
    await withConnection((conn) => conn.run(`COPY (SELECT a::INTEGER AS a, ST_Point(9, 50 + a) AS geom FROM range(4) t(a)) TO ${lit(path.join(dir, "n.shp"))} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
    const whole = Buffer.from(part("shx").subarray(0, -8));
    whole.writeUInt32BE(whole.length / 2, 24);
    expect(await saidOf("o.zip", zipped(whole))).toEqual([lacking("n.shp", "it has 3 shapes for 4 rows: 1 row came without a geometry")]);
  });
  it("and a table that has no geometry at all says nothing of it", async () => {
    expect(await saidOf("t.csv", "a,b\n1,2\n")).toEqual([]);
  });
});

describe("a TopoJSON", () => {
  const topology = (objects: object, arcs: unknown[] = []) => JSON.stringify({ arcs, objects, type: "Topology" });
  const group = (...geometries: object[]) => ({ type: "GeometryCollection", geometries });
  const own = "only the first of a TopoJSON's objects is imported, so save";
  it("names its objects that are not imported, five of many", async () => {
    const { tables, skipped } = await answerOf("t.json", topology({ loose: point(7), "Länder \"alt\".x": group(point(1), point(2)), "l\u00e4nd": group(point(3)) }));
    expect(tables[0].rowCount).toBe(2);
    expect(skipped).toEqual([lacking("t.json", `2 other objects (loose, länd) are left out: ${own} each of them in a file of its own`)]);
    expect(await saidOf("u.json", topology({ a: group(point(1)), b: group(point(2)) }))).toEqual([lacking("u.json", `1 other object (b) is left out: ${own} this one in a file of its own`)]);
    expect(await saidOf("v.json", topology(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`o${i}`, group(point(i))]))))).toEqual([lacking("v.json", `8 other objects (o1, o2, o3, o4, o5 and 3 more) are left out: ${own} each of them in a file of its own`)]);
  });
  it("of many objects comes, whatever memory the engine has", async () => {
    const objects = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`o${i}`, group(...Array.from({ length: 12 }, (_, j) => ({ ...point(j), coordinates: [9, 50] })))]));
    const { tables, skipped } = await answerOf("t.json", JSON.stringify({ type: "Topology", arcs: [], objects }));
    expect(tables[0].rowCount).toBe(12);
    expect(skipped).toEqual([lacking("t.json", `2,999 other objects (o1, o2, o3, o4, o5 and 2,994 more) are left out: ${own} each of them in a file of its own`)]);
  });
  it("whose first collection has no list of shapes is told by the one that is imported", async () => {
    const files: [string, object][] = [["n.json", { type: "GeometryCollection", geometries: null }], ["m.json", { type: "GeometryCollection" }], ["o.json", { geometries: {}, type: "GeometryCollection" }]];
    for (const [name, empty] of files) {
      const { tables, skipped } = await answerOf(name, topology({ empty, land: group(point(1), point(2)), sea: group(point(3)) }));
      expect(tables[0].rowCount, name).toBe(2);
      expect(skipped, name).toEqual([lacking(name, `2 other objects (empty, sea) are left out: ${own} each of them in a file of its own`)]);
    }
  });
  it("is counted alike wherever its pieces end, and is none where it is not written as JSON", async () => {
    const file = path.join(dir, "t.json"), long = "x".repeat(300);
    const text = `{ "a": "\\\\" , "type":"Topology", "objects" : {"loose":{"type":"Point","coordinates":[1,2]},"on\\u0065":{"geometries":[{"type":"Point","coordinates":[1 , 2 , -3]},{"type":"X","properties":{"geometries":[1,2],"type":"GeometryCollection","coordinates":["9","9","9"]}}],"type":"GeometryCollection"},"${long}":{"type":"Point","coordinates":[1,2]},"none":{"type":"GeometryCollection","geometries":[ ]}},"arcs":[[[1,2],[3,4],[5,6]]]}`;
    const found = { objects: 4, names: ["loose", "one", "x".repeat(256), "none"], first: { at: 1, holds: 2, heights: true }, heights: { points: true, lines: false } };
    for (let before = 0; before < text.length; before += 13) {
      // White space before it moves the end of the first piece through it.
      await writeFile(file, " ".repeat(1024 * 1024 - before) + text);
      expect(await topologyOf(file), String(before)).toEqual(found);
    }
    await writeFile(file, text.replace("[5,6]", "[5,6,7]"));
    expect(await topologyOf(file)).toEqual({ ...found, heights: { points: true, lines: true } });
    for (const other of ["{'objects':{}}", '{"objects":{}', '{"objects":{}}}', '{"objects":{}/* */}']) {
      await writeFile(file, other);
      expect(await topologyOf(file), other).toBeNull();
    }
  });
  it("of a million entries is counted, and only a few names of it are kept", async () => {
    const file = path.join(dir, "t.json");
    await writeFile(file, `{"type":"Topology","objects":{${'"a":0,'.repeat(1_000_000)}"land":{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[9,50]}]}},"arcs":[]}`);
    expect(await topologyOf(file)).toEqual({ objects: 1_000_001, names: Array(6).fill("a"), first: { at: 1_000_000, holds: 1, heights: false }, heights: { points: false, lines: false } });
    // Neither brackets in one another nor one text without an end are kept.
    await writeFile(file, `{"objects":${"[".repeat(1_000_000)}`);
    expect(await topologyOf(file)).toBeNull();
    await writeFile(file, `{"objects":{"${"n".repeat(3_000_000)}":0}}`);
    expect((await topologyOf(file))!.names).toEqual(["n".repeat(256)]);
  });
  it("counts its shapes that are left out, and those that come empty for their heights", async () => {
    expect(await saidOf("t.json", topology({ one: group(point(1), { type: null, properties: { a: 2 } }, { type: "Nonsense" }) }))).toEqual([lacking("t.json", "2 of its 3 shapes have no geometry Dezfil reads and are left out")]);
    const empty = (n: string) => `${n} empty: Dezfil reads a TopoJSON's positions without heights only`;
    expect(await saidOf("p.json", topology({ one: group(point(1), point(2, [9, 50, 7])) }))).toEqual([lacking("p.json", empty("1 geometry is"))]);
    expect(await saidOf("l.json", topology({ one: group({ type: "LineString", arcs: [0] }, { type: "LineString", arcs: [~0] }) }, [[[9, 50, 7], [9, 51, 7]]]))).toEqual([lacking("l.json", empty("2 geometries are"))]);
  });
  it("that comes whole says nothing", async () => {
    expect(await saidOf("t.json", topology({ one: group(point(1), { type: "MultiPoint", coordinates: [[1, 2], [3, 4], [5, 6]] }) }))).toEqual([]);
    expect(await saidOf("u.json", topology({ x: point(1), y: point(2) }))).toEqual([]);
  });
});

describe("a KML", () => {
  const kml = (body: string) => `<?xml version="1.0"?><k:kml xmlns:k="http://www.opengis.net/kml/2.2"><k:Document>${body}</k:Document></k:kml>`;
  const mark = (inside: string) => `<k:Placemark><k:name>a</k:name>${inside}</k:Placemark>`, shape = "<k:Point><k:coordinates>9,50</k:coordinates></k:Point>";
  it("counts its placemarks without a shape over all of its layers", async () => {
    const text = kml(`<k:Folder><k:name>f</k:name>${mark(shape)}${mark("")}</k:Folder><k:Folder><k:name>g</k:name>${mark(shape)}${mark("<k:Model/>")}</k:Folder><!-- ${mark("")} --><k:description><![CDATA[<Placemark ><ExtendedData>]]></k:description>`);
    const reason = "2 of 4 placemarks have no shape Dezfil reads and are left out";
    expect(await saidOf("k.kml", text)).toEqual([lacking("k.kml", reason)]);
    expect(await saidOf("z.kmz", buildZip([{ name: "doc.kml", data: Buffer.from(text) }]))).toEqual([lacking("z.kmz", reason)]);
  });
  it("says which of its values are not read", async () => {
    expect(await saidOf("k.kml", kml(mark(`<k:ExtendedData><k:Data name="x"><k:value>1</k:value></k:Data></k:ExtendedData>${shape}`)))).toEqual([lacking("k.kml", "its ExtendedData is left out: only names, descriptions and shapes are read")]);
    expect(await saidOf("l.kml", kml(mark(`<k:TimeStamp><k:when>2024</k:when></k:TimeStamp><k:ExtendedData/>${shape}`)))).toEqual([lacking("l.kml", "its TimeStamp and ExtendedData are left out: only names, descriptions and shapes are read")]);
  });
  it("that comes whole says nothing", async () => {
    expect(await saidOf("k.kml", kml(mark(shape)))).toEqual([]);
  });
  it("is counted alike wherever its pieces end", () => {
    const text = Buffer.from(`${"<Placemark>".repeat(3)}<!--${"<Placemark>".repeat(9)}--><Placemark/><![CDATA[<Placemark>]]><PlacemarkX/><a:Placemark\n><!-- - -- <ExtendedData>`);
    for (const size of [1, 2, 7, 63, 64, 65, 1000]) {
      const { see, found } = kmlCounter();
      for (let from = 0; from < text.length; from += size) see(text.subarray(from, from + size));
      expect(found(), String(size)).toEqual({ placemarks: 5, unread: [] });
    }
  });
});

describe("dates that are none", () => {
  it("are counted in a GeoJSON and in a GeoPackage, and a blank one is not", async () => {
    // The reader takes a column for dates where the most of them are.
    const said = (n: string, column: string) => `${n} of the dates in "${column}" cannot be read, and may be wrong or missing`;
    const file = path.join(dir, "d.gpkg");
    buildGpkg(file, [{ name: "places", kind: "points", rows: [[9, 50, "2024-01-01"], [9, 51, "unknown"], [9, 52, ""], [9, 53, "24:00"]] }]);
    const db = new Database(file);
    db.exec("ALTER TABLE places ADD COLUMN day DATE; UPDATE places SET day = name");
    db.close();
    expect(await saidOf("d.gpkg")).toEqual([lacking("places", said("2", "day"))]);
    expect(await saidOf("e.geojson", collection([feature(at, { when: "2023-02-28T10:00:00+02:00" }), feature(at, { when: "2023-02-29T10:00:00+02:00" }), feature(at, { when: null })]))).toEqual([lacking("e.geojson", said("1", "when"))]);
  });
});

it("a Shapefile's date that is none is counted, and a blank one is not", async () => {
  await withConnection((conn) => conn.run(`COPY (SELECT a::INTEGER AS a, DATE '2024-02-20' + a::INTEGER AS day, ST_Point(9, 50) AS geom FROM range(4) t(a)) TO ${lit(path.join(dir, "d.shp"))} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
  const part = (end: string) => readFileSync(path.join(dir, `d.${end}`)), dbf = part("dbf");
  for (const [written, put] of [["20240221", "20240231"], ["20240222", "        "], ["20240223", "00000000"]]) dbf.write(put, dbf.indexOf(written), "latin1");
  expect(await saidOf("d.zip", buildZip([{ name: "d.shp", data: part("shp") }, { name: "d.shx", data: part("shx") }, { name: "d.dbf", data: dbf }]))).toEqual([lacking("d", '1 of the dates in "day" cannot be read, and came as none')]);
});

it("a GeoParquet whose geometry is written in lists of numbers says why it has none", async () => {
  const file = path.join(dir, "made.parquet"), geo = { version: "1.1.0", primary_column: "geometry", columns: { geometry: { encoding: "point", geometry_types: ["Point"] } } };
  await withConnection((conn) => conn.run(`COPY (SELECT 1 AS a, {x: 9.0::DOUBLE, y: 50.0::DOUBLE} AS geometry) TO ${lit(file)} (FORMAT PARQUET, KV_METADATA {geo: ${lit(JSON.stringify(geo))}})`));
  expect(await saidOf("p.parquet", readFileSync(file))).toEqual([lacking("p.parquet", 'its geometry is written as "point", which Dezfil does not read: save it with the encoding WKB')]);
});

it("the answer names it beside the table, and a whole file's answer stays the table", async () => {
  const short = toIngestResponse(await answerOf("p.geojson", collection([feature(at), feature(null)]))), whole = toIngestResponse(await answerOf("q.geojson", collection([feature(at)])));
  expect(short).toMatchObject({ name: "p", rowCount: 2, skipped: [lacking("p.geojson", "1 of 2 rows has no geometry")] });
  expect(short).not.toHaveProperty("tables");
  expect(whole).not.toHaveProperty("skipped");
});
