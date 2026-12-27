import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withConnection } from "@/lib/duckdb";
import { geometryRevision } from "@/lib/geometry/read";
import { setGeometry } from "@/lib/geometry/service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { getTableByName, listTables, type DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { buildGpkg } from "../../../test-support/gpkg";
import { buildZip } from "../../../test-support/zip";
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
async function shapefile(prj: string | null, place = "ST_Point(13, 52)"): Promise<Buffer> {
  const file = path.join(dir, "places.shp");
  await withConnection((conn) => conn.run(`COPY (SELECT 1 AS a, ${place} AS geom) TO ${lit(file)} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
  const members = await Promise.all(["shp", "shx", "dbf"].map(async (end) => ({ name: `places.${end}`, data: await readFile(file.replace(/shp$/, end)) })));
  return buildZip(prj === null ? members : [...members, { name: "places.prj", data: prj }]);
}
async function geopackage(definition: string): Promise<Buffer> {
  const file = path.join(dir, "made.gpkg");
  rmSync(file, { force: true });
  buildGpkg(file, [{ name: "places", kind: "points", rows: [[13, 52, "a"]] }]);
  const db = new Database(file);
  try {
    db.prepare("INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition) VALUES ('Local', 77, 'NONE', 77, ?)").run(definition);
    db.exec("UPDATE gpkg_geometry_columns SET srs_id = 77; UPDATE gpkg_contents SET srs_id = 77");
  } finally { db.close(); }
  return readFile(file);
}

const WKT = 'GEOGCS["Local",DATUM["Local",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const withGrid = (grid: string) => WKT.replace("]]", `],EXTENSION["PROJ4_GRIDS",${JSON.stringify(grid)}]]`);
const PROJJSON = { type: "GeographicCRS", name: "Local", datum: { type: "GeodeticReferenceFrame", name: "Local", ellipsoid: { name: "GRS 1980", semi_major_axis: 6378137, inverse_flattening: 298.257222101 } }, coordinate_system: { subtype: "ellipsoidal", axis: [["Longitude", "lon", "east"], ["Latitude", "lat", "north"]].map(([name, abbreviation, direction]) => ({ name, abbreviation, direction, unit: "degree" })) } };

describe("a file is read whose coordinate system is", () => {
  it.each<[string, string, () => string | Buffer | Promise<Buffer>, boolean]>([
    ["a code", "places.geojson", () => geojson(named("urn:ogc:def:crs:OGC:1.3:CRS84")), false],
    ["a code by its number", "places.geojson", () => geojson({ type: "EPSG", properties: { code: 4326 } }), false],
    ["a code of the OGC's kind", "places.geojson", () => geojson({ type: "OGC", properties: { urn: "urn:ogc:def:crs:EPSG::4326" } }), false],
    ["a code in the legacy writing", "places.geojson", () => geojson(named("+init=epsg:4326")), false],
    ["a list of parameters", "places.geojson", () => geojson(named("+proj=longlat +ellps=GRS80 +no_defs")), false],
    ["a definition in WKT", "places.geojson", () => geojson(named(WKT)), false],
    ["a definition in JSON", "places.parquet", () => geoparquet(PROJJSON), false],
    ["a projection file", "places.zip", () => shapefile(WKT), false],
    ["a projection file with a semicolon at its end", "places.zip", () => shapefile(`${WKT};\r\n`), false],
    ["a projection file with a national grid", "places.zip", () => shapefile(withGrid("@BETA2007.gsb")), false],
    ["a projection file with a quote in a name", "places.zip", () => shapefile(WKT.replace('"Local"', '"Netz ""Alt"" Köln"')), false],
    ["a projection file in the former writing", "places.zip", () => shapefile("Projection    GEOGRAPHIC\nDatum         WGS84\nUnits         DD\nParameters\n"), false],
    ["an empty projection file", "places.zip", () => shapefile(""), true],
    ["no projection file", "places.zip", () => shapefile(null), true],
    ["a definition of its own", "places.gpkg", () => geopackage(WKT), false],
    ["a definition with several grids to try", "places.gpkg", () => geopackage(withGrid("@conus,@alaska,@ntv2_0.gsb,@ntv1_can.dat")), false],
    ["a text that is no definition", "places.gpkg", () => geopackage("not known, ask the office"), true],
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
    ["geojson", itself, () => geojson({ type: "OGC", properties: { urn: part } })],
    ["geojson", itself, () => geojson({ TYPE: "ogc", PROPERTIES: { URN: part } })],
    ["geojson", itself, () => geojson({ type: "EPSG", properties: { code: part } })],
    ["geojson", itself, () => geojson({ type: "office", properties: { name: part } })],
    ["geojson", itself, () => geojson(named("EPSG:4326")).replace('"name":"EPSG:4326"', '"name":"EPSG:4326","name":"EPSG:4326"')],
    ["geojson", itself, () => geojson({ ...named("EPSG:4326"), crs: named("EPSG:4326") })],
    ["parquet", again, () => geoparquet({ ...PROJJSON, office: "harbour" })],
    ["zip", `${again}, or take the .prj file out of the zip and choose the projection on the dataset's page`, () => shapefile(part)],
    ["gpkg", again, () => geopackage(part)],
  ])("%s: %s", async (ending, why, content) => {
    const format = { geojson: "geojson", parquet: "geoparquet", zip: "shapefile", gpkg: "geopackage" }[ending];
    await expect(upload(`places.${ending}`, await content())).rejects.toMatchObject({ code: "malformed_file", status: 422, message: `The file could not be read as ${format}: ${why}` });
    expect(listTables()).toEqual([]);
  });

  it.each(["from its start", "further on"])("and a GeoPackage whose table of systems is damaged %s is told that", async (where) => {
    const file = path.join(dir, "asked.gpkg");
    await writeFile(file, await geopackage(WKT));
    const db = new Database(file), page = db.pragma("page_size", { simple: true }) as number;
    for (let i = 100; i < 200; i++) db.prepare("INSERT INTO gpkg_spatial_ref_sys (srs_name, srs_id, organization, organization_coordsys_id, definition) VALUES ('Local', ?, 'NONE', ?, ?)").run(i, i, `${WKT}${" ".repeat(i)}`);
    const [root] = db.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'gpkg_spatial_ref_sys'").pluck().all() as number[];
    db.close();
    const content = await readFile(file), broken = where === "further on" ? Math.floor(content.lastIndexOf(`${WKT}${" ".repeat(190)}`) / page) : root - 1;
    content.fill(0xff, broken * page, (broken + 1) * page);
    await expect(upload("places.gpkg", content)).rejects.toMatchObject({ code: "malformed_file", message: 'The file could not be read as geopackage: it is damaged: its table of coordinate systems, "gpkg_spatial_ref_sys", cannot be read' });
  });

  it("and a Shapefile without its projection file takes the projection a person chooses", async () => {
    const table = await upload("places.zip", await shapefile(null, "ST_Point(500000, 5761038.212)"));
    expect(table.crsAssumed).toBe(true);
    await setGeometry(testAccountScope(), table.name, geometryRevision(table), { format: "wkb", columns: [table.geometryColumn!], epsg: 25832 });
    expect(await placeOf(getTableByName(table.name)!)).toEqual([9, 52]);
  });
});
