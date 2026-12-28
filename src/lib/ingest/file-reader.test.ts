import { mkdtempSync, rmSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeMetadataDb } from "@/lib/metadata/db";
import { listTables } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { productionSources } from "../../../test-support/settings-consumption";
import { buildGpkg } from "../../../test-support/gpkg";
import { buildZip } from "../../../test-support/zip";
import { withConnection } from "@/lib/duckdb";
import { ApiError } from "@/lib/api/errors";
import { withTrustedOperation } from "@/lib/trusted-operation";
import { fileLayers, prepareGeojson, prepareKml } from "./file-reader";
import { ingestSource } from "./gdal-formats";
import { lit } from "./sql";

/** The whole road an upload takes: a file under a name, and what comes of it. */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "file-reader-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

async function upload(name: string, content: string | Buffer) {
  const file = path.join(dir, name);
  await writeFile(file, content);
  return ingestSource(testAccountScope(), file, name);
}
const left = async (folder: string) => readdir(path.join(dir, "data", folder)).catch(() => []);
async function refused(name: string, content: string | Buffer, message: RegExp | string = "") {
  await expect(upload(name, content)).rejects.toMatchObject({ code: "malformed_file", status: 422, message: expect.stringMatching(message) });
  expect([listTables(), await left("tables"), await left("tmp")]).toEqual([[], [], []]);
}

const point = { type: "Point", coordinates: [13.4, 52.5] }, feature = { type: "Feature", properties: { name: "a" }, geometry: point };
const collection = { type: "FeatureCollection", features: [feature, feature] };
const NS = 'xmlns="http://www.opengis.net/kml/2.2"', DECLARED = '<?xml version="1.0" encoding="UTF-8"?>';
const mark = "<Placemark><name>a</name><Point><coordinates>13.4,52.5</coordinates></Point></Placemark>";
const kml = `<kml ${NS}><Document><name>Places</name>${mark}</Document></kml>`, bare = `<kml ${NS}><Document></Document></kml>`;
const gpx = `<gpx version="1.1" creator="x" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="52.5" lon="13.4"><name>a</name></wpt></gpx>`;
const gpkg = async (layers: Parameters<typeof buildGpkg>[1]) => {
  const file = path.join(dir, "made.gpkg");
  rmSync(file, { force: true });
  buildGpkg(file, layers);
  return readFile(file);
};
const harbours = () => gpkg([{ name: "harbours", kind: "points", rows: [[13.4, 52.5, "a"]] }]);
const jsonFg = (features: object[]) => JSON.stringify({ type: "FeatureCollection", conformsTo: ["[ogc-json-fg-1-0.2:core]"], coordRefSys: "[EPSG:25833]", features });

describe("a GeoJSON file", () => {
  it.each<[string, string, number]>([
    ["a collection", JSON.stringify(collection), 2],
    ["a collection after a byte order mark", `\ufeff${JSON.stringify(collection)}`, 2],
    ["a collection with a projection of its own", JSON.stringify({ ...collection, crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::4326" } } }), 2],
    ["a collection of nothing", JSON.stringify({ type: "FeatureCollection", features: [] }), 0],
    ["one feature", JSON.stringify(feature), 1],
    ["one geometry", JSON.stringify(point), 1],
    ["a geometry collection", JSON.stringify({ type: "GeometryCollection", geometries: [point, point] }), 1],
    ["a feature on each line", `${JSON.stringify(feature)}\n${JSON.stringify(feature)}\n`, 2],
    ["a text sequence", `\x1e${JSON.stringify(feature)}\n\x1e${JSON.stringify(feature)}\n`, 2],
    ["TopoJSON", JSON.stringify({ type: "Topology", arcs: [], objects: { places: { type: "GeometryCollection", geometries: [{ ...point, properties: { name: "a" } }] } } }), 1],
    ["the JSON of ArcGIS", JSON.stringify({ geometryType: "esriGeometryPoint", spatialReference: { wkid: 4326 }, fields: [{ name: "name", type: "esriFieldTypeString", alias: "name" }], features: [{ attributes: { name: "a" }, geometry: { x: 13.4, y: 52.5 } }] }), 1],
  ])("is read as %s, under either of its names", async (_kind, content, rows) => {
    for (const name of ["places.geojson", "places.json"]) {
      expect((await upload(name, content)).tables).toMatchObject([{ format: "geojson", rowCount: rows }]);
    }
  });

  // Names the reader takes for JSON-FG's, in files that are none.
  const roads = (properties: object) => ({ ...feature, properties: { name: "a", ...properties } });
  const named: [string, object][] = [["featureType", { featureType: "road" }], ["coordRefSys", { coordRefSys: "local" }], ["time", { time: { date: "2026-01-01" } }], ["time", { time: { timestamp: "2026-01-01T00:00:00Z" } }], ["time", { time: { interval: ["2026-01-01", ".."] } }], ["place", { place: { type: "town", name: "b" } }], ["conformsTo", { conformsTo: ["a", "[ogc-json-fg-1-0.1:core]"] }]];
  it.each(named)("is read whole where a property is named %s", async (property, properties) => {
    const one = roads(properties), all = { type: "FeatureCollection", features: [one, one, one] };
    for (const [content, rows] of [[JSON.stringify(all), 3], [`\ufeff${JSON.stringify(all, null, 2)}`, 3], [JSON.stringify(one), 1], [[one, one, one].map((line) => JSON.stringify(line)).join("\n"), 3], [JSON.stringify({ ...all, features: [{ ...one, geometry: null }] }), 1]] as const) {
      const [table] = (await upload("roads.geojson", content)).tables;
      expect(table).toMatchObject({ format: "geojson", rowCount: rows });
      const [columns, row] = await withConnection(async (conn) => { const read = await conn.runAndReadAll(`SELECT * EXCLUDE (OGC_FID) FROM read_parquet(${lit(path.join(dir, "data", table.file))}) LIMIT 1`); return [read.columnNames(), read.getRowObjectsJson()[0]]; });
      expect(columns).toEqual(["name", property, "geom"]);
      expect(row).toMatchObject({ name: "a" });
    }
    expect(await left("tmp")).toEqual([]);
  });

  it("is read feature by feature where a property has such a name: in the order of the file, and every line", async () => {
    // Read all at once, its rows come in the order of the ids.
    const ids = [9, 7, 8], all = ids.map((id) => ({ ...roads({ featureType: "road", features: [] }), id }));
    const order = async (content: string) => { const [table] = (await upload("roads.geojson", content)).tables; return withConnection(async (conn) => (await conn.runAndReadAll(`SELECT OGC_FID::INTEGER FROM read_parquet(${lit(path.join(dir, "data", table.file))})`)).getRowsJson().flat()); };
    for (const list of ['"features":', '"note":{"features":[]},"features" : ']) expect(await order(`{"type":"FeatureCollection",${list}${JSON.stringify(all)}}`)).toEqual(ids);
    expect(await order(all.map((one) => JSON.stringify(one)).join("\n"))).toHaveLength(3);
    // Where a file begins with properties, the reader looks further for the names.
    const late = JSON.stringify({ properties: { text: "x".repeat(7000), featureType: "road" }, type: "Feature", geometry: point });
    expect(await order(`${late}\n${late}`)).toHaveLength(2);
  });

  it("is read by its geometry where it has a shape of JSON-FG's as well, and without a feature", async () => {
    expect((await upload("places.geojson", jsonFg([{ ...feature, time: null, place: { ...point, coordinates: [390000, 5820000] } }]))).tables).toMatchObject([{ rowCount: 1, geometryType: "POINT" }]);
    for (const content of [jsonFg([]), JSON.stringify({ type: "FeatureCollection", featureType: "road", features: [] })]) expect((await upload("places.geojson", content)).tables).toMatchObject([{ rowCount: 0 }]);
  });

  it("is read where another object holds it, whatever its properties are named", async () => {
    for (const properties of [{ name: "a" }, { featureType: "road" }]) {
      for (const held of [{ ...feature, properties }, { type: "FeatureCollection", features: [{ ...feature, properties }] }, point]) {
        expect((await upload("places.geojson", JSON.stringify({ made: "by hand", data: held }))).tables).toMatchObject([{ rowCount: 1, geometryType: "POINT" }]);
      }
    }
  });

  it("is refused in one plain sentence where the content is of another kind or damaged", async () => {
    const lines = (...objects: unknown[]) => objects.map((one) => JSON.stringify(one)).join("\n"), roadsOf = (count: number) => ({ type: "FeatureCollection", features: Array(count).fill(roads({ featureType: "road" })) });
    for (const content of [lines({ a: 1 }, { a: 2 }), lines({ lat: 52.5, lon: 13.4, featureType: "road" }, { lat: 52.6, lon: 13.5, featureType: "road" }), lines({}, {}), lines(collection, collection), lines(roadsOf(2), roadsOf(3)), JSON.stringify(roadsOf(2)) + JSON.stringify(roadsOf(3))]) {
      await refused("places.geojson", content, /^The file could not be read as geojson: something else begins in line [12], behind the end of what it holds: /);
    }
    await refused("places.geojson", JSON.stringify(collection).slice(0, 60), /^The file could not be read as geojson: what begins in line 1 has no end: /);
    for (const content of [JSON.stringify({ type: "FeatureCollection", featureType: "road", features: [1, null] }), kml, bare, gpx, "name,lon,lat\na,13.4,52.5\n", await harbours(), jsonFg([{ ...feature, geometry: null, time: null, place: point }]), '{"featureType":"road"}', JSON.stringify({ type: "Roads", featureType: "road", features: [feature] })]) {
      await refused("places.geojson", content, /^The file could not be read as geojson: the file is not readable as a spatial dataset$/);
    }
  });
});

describe("a KML file", () => {
  it.each<[string, string | Buffer]>([
    ["nothing before its root", kml],
    ["an XML declaration", `${DECLARED}\n${kml}`],
    ["a byte order mark", `\ufeff${DECLARED}${kml}`],
    ["white space before its root", `\n  ${kml}`],
    ["a comment before its root", `${DECLARED}<!-- ${"made by hand ".repeat(300)}-->${kml}`],
    ["a document type with a word of its own", `${DECLARED}<!DOCTYPE kml [<!ENTITY p "Places">]>${kml.replace("Places", "&p;")}`],
    ["a document type kept elsewhere", `${DECLARED}<!DOCTYPE kml SYSTEM "kml.dtd">${kml}`],
    ["another encoding", Buffer.from(`<?xml version='1.0' encoding='ISO-8859-1'?>${kml.replace("Places", "Stra\u00dfen")}`, "latin1")],
    ["the older namespace", kml.replace(NS, 'xmlns="http://earth.google.com/kml/2.1"')],
    ["a prefix on its names", `${DECLARED}${kml.replace(NS, NS.replace("xmlns", "xmlns:k")).replaceAll(/<(\/?)(?=[A-Za-z])/g, "<$1k:")}`],
  ])("is read with %s, as it is and in a .kmz", async (_what, content) => {
    for (const [name, bytes] of [["places.kml", content], ["places.kmz", buildZip([{ name: "doc.kml", data: Buffer.from(content) }])]] as const) {
      expect((await upload(name, bytes)).tables).toMatchObject([{ format: "kml", rowCount: 1, geometryType: "POINT" }]);
    }
    expect(await left("tmp")).toEqual([]);
  });

  it("is refused where the content is of another kind, also after a KML's end", async () => {
    for (const content of [gpx, `${DECLARED}${kml}${gpx}`, `${gpx}${kml}`, JSON.stringify(collection), "name,lon,lat\na,13.4,52.5\n", await harbours(), ""]) {
      await refused("places.kml", content, /not readable as a spatial dataset$/);
      await refused("places.kmz", buildZip([{ name: "doc.kml", data: Buffer.from(content) }]), /not readable as a spatial dataset$/);
    }
  });

  it("is refused before it is read where it holds no layer", async () => {
    await refused("places.kml", bare, /contains no spatial layers$/);
  });
});

describe("a GeoPackage and a Shapefile", () => {
  it("are refused where the content is of another kind", async () => {
    for (const content of [`${DECLARED}${kml}`, gpx, JSON.stringify(collection), ""]) {
      await refused("places.gpkg", content, /not readable as a spatial dataset$/);
      await refused("places.zip", buildZip([{ name: "places.shp", data: Buffer.from(content) }]), /not readable as a spatial dataset$/);
    }
  });

  it("are refused where a database of another kind goes by a GeoPackage's name", async () => {
    const file = path.join(dir, "plain.sqlite"), db = new Database(file);
    db.exec("CREATE TABLE places (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO places VALUES (1, 'a')");
    db.close();
    await refused("places.gpkg", await readFile(file), /not readable as a spatial dataset$/);
  });

  it("are refused before they are read where they hold no layer", async () => {
    await refused("places.gpkg", await gpkg([]), /not readable as a spatial dataset$/);
    await refused("places.gpkg", await gpkg([{ name: "codes", kind: "attributes", rows: [["a", "b"]] }]), /contains no spatial layers/);
  });

  it("are read where a layer holds nothing", async () => {
    expect((await upload("places.gpkg", await gpkg([{ name: "harbours", kind: "points", rows: [] }]))).tables).toMatchObject([{ rowCount: 0 }]);
    // A Shapefile and its index of points, each a header: length in words, version, kind.
    const header = Buffer.alloc(100);
    header.writeInt32BE(9994, 0); header.writeInt32BE(50, 24); header.writeInt32LE(1000, 28); header.writeInt32LE(1, 32);
    expect((await upload("places.zip", buildZip([{ name: "places.shp", data: header }, { name: "places.shx", data: header }]))).tables).toMatchObject([{ rowCount: 0 }]);
  });
});

it("asks the reader nothing of a file that begins as another kind", async () => {
  const file = path.join(dir, "file"), runAndReadAll = vi.fn();
  for (const content of [`${DECLARED}${kml}`, gpx, JSON.stringify(collection), "name,lon,lat\na,13.4,52.5\n", "", Buffer.alloc(200)]) {
    await writeFile(file, content);
    for (const format of ["shapefile", "geopackage", "kml"] as const) expect(await fileLayers({ runAndReadAll } as never, format, file)).toBeNull();
  }
  expect(runAndReadAll).not.toHaveBeenCalled();
});

it("makes no copy of a GeoJSON that has none of the names the reader stumbles over", async () => {
  const file = path.join(dir, "file"), copy = path.join(dir, "copy");
  for (const content of ['{"a":1}\n{"a":2}', JSON.stringify(collection), '{"time":"10:00","place":"town","featureType":1,"conformsTo":["a"]}', JSON.stringify({ note: "x".repeat(6000), featureType: "road" })]) {
    await writeFile(file, content);
    expect(await prepareGeojson(file, copy)).toBeNull();
  }
  expect(await readdir(dir)).not.toContain("copy");
});

it.each<[string, string, string]>([
  ["a list of conformances again and again", '{"properties":{', '"conformsTo":["a"],'],
  ["white space after a list of conformances", '{"properties":{"conformsTo":[', " "],
  ["escaped quotes and no end", '{"coordRefSys":0,', '"\\'],
  ["escaped quotes in a text without an end", '{"coordRefSys":0,"', '\\"'],
  ["a text without an end", '{"coordRefSys":0,"', "a"],
  ["features that are no list", '{"coordRefSys":0,', '"features":0,'],
  ["features before white space", '{"coordRefSys":0,', `"features"${" ".repeat(1000)}`],
  ["places before white space", '{"coordRefSys":0,', `"place":{${" ".repeat(50)}`],
  ["a place before white space without an end", '{"coordRefSys":0,"place":{', " "],
  ["white space before the properties", "{", " "],
])("looks a file over in one pass, whatever its text says: %s", async (_text, start, again) => {
  const file = path.join(dir, "long.geojson");
  await writeFile(file, start + again.repeat(1_000_000 / again.length));
  const begun = performance.now();
  await prepareGeojson(file, `${file}.copy`);
  expect(performance.now() - begun).toBeLessThan(1000);
});

it("takes no layers from a reader that names another kind", async () => {
  // No file here begins as one kind and is read as another, so a stand-in answers.
  const file = path.join(dir, "file"), layers = ["a layer"];
  await writeFile(file, await harbours());
  for (const [named, taken] of [["GPKG", layers], ["SQLite", null]] as const) {
    const told = { getRowObjects: () => [{ driver_short_name: named, layers }] };
    await withConnection(async (conn) => {
      expect(await fileLayers({ runAndReadAll: async (sql: string) => sql.includes("ST_Read_Meta") ? told : conn.runAndReadAll(sql) } as never, "geopackage", file)).toEqual(taken);
    });
  }
});

it("leaves the reader no kind but KML for the copy of a .kml", async () => {
  const file = path.join(dir, "file.kml"), copy = path.join(dir, "copy.kml");
  await withConnection(async (conn) => {
    const kinds = async (of: string) => (await conn.runAndReadAll(`SELECT driver_short_name FROM ST_Read_Meta(${lit(of)})`)).getRowsJson().flat();
    for (const [content, itself, copied] of [[gpx, "GPX", []], [await harbours(), "GPKG", []], [JSON.stringify(collection), "GeoJSON", []], [kml, "KML", ["KML"]]] as const) {
      await writeFile(file, content);
      await prepareKml(file, copy);
      expect([await kinds(file), await kinds(copy)]).toEqual([[itself], copied]);
    }
  });
});

it.each([["KML", prepareKml], ["GeoJSON", prepareGeojson]] as const)("ends the copy of a %s with its operation", async (_kind, prepare) => {
  const file = path.join(dir, "file"), copy = path.join(dir, "copy");
  await writeFile(file, '{"featureType":"road"}');
  const late = new ApiError("data_processing_timeout", "The import took too long.", 503);
  let ended: Promise<unknown> | undefined;
  await expect(withTrustedOperation({ kind: "import", name: "A copy" }, async (operation) => {
    operation.refuse(late);
    ended = prepare(file, copy);
    await ended;
  })).rejects.toBe(late);
  await expect(ended).rejects.toBe(late);
});

it("opens every file with the engine's geospatial reader in one module", () => {
  const callers = Object.entries(productionSources(process.cwd())).filter(([, text]) => /ST_Read\w*\(/i.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ""))).map(([file]) => file);
  expect(callers).toEqual(["src/lib/ingest/file-reader.ts"]);
});
