import { mkdtempSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withConnection } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import { listTables, type DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestSource } from "./gdal-formats";
import { lit } from "./sql";

/** One point at 13 east and 52 north, in every kind of file that names its
 * coordinate system, and the ways in which files name it. */
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "named-systems-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

async function upload(name: string, content: string | Buffer): Promise<DataTable> {
  await writeFile(path.join(dir, name), content);
  return (await ingestSource(testAccountScope(), path.join(dir, name), name)).tables[0];
}
const placeOf = async (table: DataTable) => {
  const [row] = (await withConnection(async (conn) => conn.runAndReadAll(`SELECT ST_X(${table.geometryColumn}) AS x, ST_Y(${table.geometryColumn}) AS y FROM read_parquet(${lit(path.join(process.env.DEZFIL_DATA_DIR!, table.file))})`))).getRowObjects();
  return [row.x, row.y].map((value) => Number(Number(value).toFixed(6)));
};

const geojson = (crs: unknown) => JSON.stringify({ type: "FeatureCollection", crs, features: [{ type: "Feature", properties: { a: 1 }, geometry: { type: "Point", coordinates: [13, 52] } }] });
const named = (name: unknown) => ({ type: "name", properties: { name } });
async function geoparquet(crs: object): Promise<Buffer> {
  const file = path.join(dir, "made.parquet"), geo = { version: "1.0.0", primary_column: "geometry", columns: { geometry: { encoding: "WKB", geometry_types: ["Point"], crs } } };
  await withConnection((conn) => conn.run(`COPY (SELECT ST_AsWKB(ST_Point(13, 52))::BLOB AS geometry) TO ${lit(file)} (FORMAT PARQUET, KV_METADATA {geo: ${lit(JSON.stringify(geo))}})`));
  return readFile(file);
}
const WKT = 'GEOGCS["Local",DATUM["Local",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const PROJJSON = { type: "GeographicCRS", name: "Local", datum: { type: "GeodeticReferenceFrame", name: "Local", ellipsoid: { name: "GRS 1980", semi_major_axis: 6378137, inverse_flattening: 298.257222101 } }, coordinate_system: { subtype: "ellipsoidal", axis: [["Longitude", "lon", "east"], ["Latitude", "lat", "north"]].map(([name, abbreviation, direction]) => ({ name, abbreviation, direction, unit: "degree" })) } };

describe("a file is read whose coordinate system is", () => {
  it.each<[string, string, () => string | Buffer | Promise<Buffer>, boolean]>([
    ["a code", "places.geojson", () => geojson(named("urn:ogc:def:crs:OGC:1.3:CRS84")), false],
    ["a code by its number", "places.geojson", () => geojson({ type: "EPSG", properties: { code: 4326 } }), false],
    ["a code in the legacy writing", "places.geojson", () => geojson(named("+init=epsg:4326")), false],
    ["a list of parameters", "places.geojson", () => geojson(named("+proj=longlat +ellps=GRS80 +no_defs")), false],
    ["a definition in WKT", "places.geojson", () => geojson(named(WKT)), false],
    ["a definition in JSON", "places.parquet", () => geoparquet(PROJJSON), false],
  ])("%s, in %s", async (_, name, content, assumed) => {
    const table = await upload(name, await content());
    expect(await placeOf(table)).toEqual([13, 52]);
    expect(table.crsAssumed).toBe(assumed);
  });
});

describe("a file is refused whose coordinate system has a part that is not known", () => {
  const part = WKT.replace(/\]$/, ',OFFICE["harbour"]]'), again = "its coordinate system names a file, or is not clear. Export it again in a system with a code, such as EPSG:4326";
  const itself = 'its coordinate system is a link, names a file, or is not clear. It has to be named itself, such as "EPSG:4326"';
  it.each<[string, string, () => string | Promise<Buffer>]>([
    ["geojson", itself, () => geojson(named(part))],
    ["geojson", itself, () => geojson({ ...named("EPSG:4326"), crs: named("EPSG:4326") })],
    ["parquet", again, () => geoparquet({ ...PROJJSON, office: "harbour" })],
  ])("%s: %s", async (ending, why, content) => {
    const format = { geojson: "geojson", parquet: "geoparquet" }[ending];
    await expect(upload(`places.${ending}`, await content())).rejects.toMatchObject({ code: "malformed_file", status: 422, message: `The file could not be read as ${format}: ${why}` });
    expect(listTables()).toEqual([]);
  });
});
