import { mkdtempSync, rmSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeMetadataDb } from "@/lib/metadata/db";
import { listTables } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { buildGpkg } from "../../../test-support/gpkg";
import { ingestSource } from "./gdal-formats";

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
const NS = 'xmlns="http://www.opengis.net/kml/2.2"';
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

  it("is refused where the content is of another kind", async () => {
    for (const content of [kml, bare, gpx, "name,lon,lat\na,13.4,52.5\n", await harbours(), jsonFg([]), jsonFg([{ ...feature, geometry: null, time: null, place: point }])]) {
      await refused("places.geojson", content, /^The file could not be read as geojson/);
    }
  });
});
