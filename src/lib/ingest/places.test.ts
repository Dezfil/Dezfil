import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GRIDS } from "../../../test-support/grids";
import { buildZip } from "../../../test-support/zip";
import { withConnection } from "@/lib/duckdb";
import { geometryRevision } from "@/lib/geometry/read";
import { setGeometry } from "@/lib/geometry/service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { getTableByName } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestSource } from "./gdal-formats";
import { refreshTable } from "./refresh";
import { importFromUrl } from "./remote";
import { ident, lit } from "./sql";

/** A file lies where its coordinate system puts it, or the import says that it
 * does not, or it is refused. */
let dir: string, remote: Buffer;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => ({ statusCode: 200, headers: {}, body: Readable.from([remote]) })) }));
beforeEach(() => {
  dir = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "places-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
});
afterEach(() => { closeMetadataDb(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

const [EAST, NORTH, LON, LAT] = GRIDS[25832][0], METRES = `ST_Point(${EAST}, ${NORTH})`;
const UNNAMED = "its coordinates are not longitude and latitude, and it names no coordinate system: click WGS 84 assumed on the dataset's page and choose its projection";

/** A Parquet file of one row, as the engine writes it. */
async function parquet(columns: string, options = "GEOPARQUET_VERSION 'NONE'"): Promise<Buffer> {
  const file = path.join(dir, "made.parquet");
  await withConnection((conn) => conn.run(`COPY (SELECT 1 AS a, ${columns}) TO ${lit(file)} (FORMAT PARQUET, ${options})`));
  return readFileSync(file);
}
/** One with a description of its columns, as GeoParquet has it. */
const described = (columns: object, select = `ST_AsWKB(${METRES})::BLOB AS geometry`) => parquet(select, `KV_METADATA {geo: ${lit(JSON.stringify({ version: "1.1.0", primary_column: "geometry", columns }))}}`);
const wkb = (more: object = {}) => ({ geometry: { encoding: "WKB", geometry_types: ["Point"], ...more } });

async function shapefile(place: string) {
  await withConnection((conn) => conn.run(`COPY (SELECT 1 AS a, ${place} AS geom) TO ${lit(path.join(dir, "n.shp"))} (FORMAT GDAL, DRIVER 'ESRI Shapefile')`));
  return ["shp", "shx", "dbf"].map((end) => ({ name: `n.${end}`, data: readFileSync(path.join(dir, `n.${end}`)) }));
}

async function imported(name: string, content: string | Buffer) {
  await writeFile(path.join(dir, name), content);
  const { tables: [table], skipped } = await ingestSource(testAccountScope(), path.join(dir, name), name);
  return { table, skipped, assumed: table.crsAssumed, at: await placeOf(table.file, table.geometryColumn!) };
}
async function placeOf(file: string, column: string): Promise<number[]> {
  const [row] = await withConnection(async (conn) => (await conn.runAndReadAll(`SELECT ST_X(g), ST_Y(g) FROM (SELECT ${ident(column)} AS g FROM read_parquet(${lit(path.join(dir, "data", file))}))`)).getRows());
  return row.map(Number);
}
function expectInPlace(at: number[]) {
  expect(at[0]).toBeCloseTo(LON, 7);
  expect(at[1]).toBeCloseTo(LAT, 7);
}
const refused = (why: string) => ({ code: "malformed_file", status: 422, message: `The file could not be read as geoparquet: ${why}` });

describe("a Parquet file whose geometry column names its system", () => {
  const entry = { type: "ProjectedCRS", name: "ETRS89 / UTM zone 32N", id: { authority: "EPSG", code: 25832 } };
  it.each<[string, () => Promise<Buffer>]>([
    ["by srid:", () => parquet(`ST_SetCRS(${METRES}, 'srid:25832') AS geom`)],
    ["by an entry of the file", async () => {
      const whole = String((await withConnection(async (conn) => (await conn.runAndReadAll(`SELECT logical_type AS t FROM parquet_schema(${lit(await write(await parquet(`ST_SetCRS(${METRES}, 'EPSG:25832') AS geom`)))}) WHERE name = 'geom'`)).getRowObjects()))[0].t).slice("GeometryType(crs=".length, -1);
      return parquet(`ST_SetCRS(${METRES}, 'projjson:its own') AS geom`, `GEOPARQUET_VERSION 'NONE', KV_METADATA {"its own": ${lit(whole)}}`);
    }],
    ["by its number alone in the description", () => described(wkb({ crs: { id: entry.id } }))],
    ["beside a column inside another one", () => parquet(`{geom: ST_Point(1, 2), b: {geom: 1}} AS s, ST_SetCRS(${METRES}, 'srid:25832') AS geom`)],
    ["as a geography", async () => {
      const file = await parquet(`ST_SetCRS(${METRES}, 'srid:25832') AS geom`), at = file.indexOf(Buffer.from([0x0c, 0x22]));
      // The number of the kind in the file's own table of kinds.
      file[at + 1] = 0x24;
      return file;
    }],
  ])("%s lies in its place", async (_how, file) => {
    const { at, assumed, skipped } = await imported("p.parquet", await file());
    expectInPlace(at);
    expect([assumed, skipped]).toEqual([false, []]);
  });
  const write = async (content: Buffer) => { const file = path.join(dir, "asked.parquet"); await writeFile(file, content); return file; };

  it("by a number of ArcGIS's lies in its place", async () => {
    const { at } = await imported("p.parquet", await parquet("ST_SetCRS(ST_Point(1492237.774, 6894699.801), 'ESRI:102100') AS geom"));
    expect(at[0]).toBeCloseTo(13.405, 4);
    expect(at[1]).toBeCloseTo(52.52, 4);
  });
  it.each<[string, string, string]>([
    ["a number nobody gave out", "srid:999999", '"EPSG:999999"'],
    ["a bare number", "25832", '"25832"'],
    ["words", "nonsense", '"nonsense"'],
    ["an entry that is not there", "projjson:gone", '"projjson:gone"'],
  ])("%s is refused in words", async (_what, crs, name) => {
    await expect(imported("p.parquet", await parquet(`ST_SetCRS(${METRES}, ${lit(crs)}) AS geom`)))
      .rejects.toMatchObject(refused(`its column "geom" names a coordinate system Dezfil does not know: ${name}. Save it again in a system with an EPSG number, such as EPSG:25832`));
  });
  it("a definition that names a file is refused before the projections are asked", async () => {
    for (const crs of ["+proj=utm +zone=32 +nadgrids=/etc/passwd", "projjson:its own"]) {
      const made = await parquet(`ST_SetCRS(${METRES}, ${lit(crs)}) AS geom`, `GEOPARQUET_VERSION 'NONE', KV_METADATA {"its own": '+proj=utm +zone=32 +geoidgrids=/etc/passwd'}`);
      await expect(imported("p.parquet", made)).rejects.toMatchObject(refused("its coordinate system names a file, or is not clear. Export it again in a system with a code, such as EPSG:4326"));
    }
  });
  it.each<[string, () => Promise<Buffer>]>([
    ["null, as GeoParquet has it for an unknown one", () => described(wkb({ crs: null }), "ST_AsWKB(ST_Point(9, 50))::BLOB AS geometry")],
    ["nothing", () => described(wkb({ crs: {} }), "ST_AsWKB(ST_Point(9, 50))::BLOB AS geometry")],
    ["srid:0", () => parquet("ST_SetCRS(ST_Point(9, 50), 'srid:0') AS geom")],
  ])("%s is taken for WGS 84, which is told", async (_what, file) => {
    expect(await imported("p.parquet", await file())).toMatchObject({ at: [9, 50], assumed: true, skipped: [] });
  });
  it.each<[string, () => Promise<Buffer>]>([
    ["a description without one", () => described(wkb(), "ST_AsWKB(ST_Point(9, 50))::BLOB AS geometry")],
    ["no description", () => parquet("ST_Point(9, 50) AS geom")],
  ])("%s means WGS 84 by the format", async (_what, file) => {
    expect(await imported("p.parquet", await file())).toMatchObject({ at: [9, 50], assumed: false, skipped: [] });
  });

  it.each(["https://epsg.io/4326", "WGS84(DD)", "geographic", "LonLat", "lon/lat", "longlat", "LatLong", "CRS:84", "EPSG:4326 (WGS 84)", "+init=epsg:4326", "SRID=4326"])("%s is WGS 84", async (name) => {
    expect(await imported("p.parquet", await parquet(`ST_SetCRS(ST_Point(9, 50), ${lit(name)}) AS geom`))).toMatchObject({ at: [9, 50], assumed: false, skipped: [] });
  });
  it.each(["NA", "n/a", "NaN", "nil"])("%s names none, and is taken for WGS 84, which is told", async (name) => {
    expect(await imported("p.parquet", await parquet(`ST_SetCRS(ST_Point(9, 50), ${lit(name)}) AS geom`))).toMatchObject({ at: [9, 50], assumed: true, skipped: [] });
  });
  it.each(["deg", "LL", "WGS", "84", "v1", "1.0", "WGS 8"])("%s is only like the name of a system, and is refused", async (name) => {
    await expect(imported("p.parquet", await parquet(`ST_SetCRS(ST_Point(9, 50), ${lit(name)}) AS geom`))).rejects.toMatchObject(refused(`its column "geom" names a coordinate system Dezfil does not know: "${name}". Save it again in a system with an EPSG number, such as EPSG:25832`));
  });
  it.each(["ETRS89 / UTM zone 32N", "etrs89 / utm zone 32n"])("by the whole name of its system lies in its place: %s", async (name) => {
    const { at, assumed, skipped } = await imported("p.parquet", await parquet(`ST_SetCRS(${METRES}, ${lit(name)}) AS geom`));
    expectInPlace(at);
    expect([assumed, skipped]).toEqual([false, []]);
  });
  it("by the address of its page lies in its place, and by any other address is refused", async () => {
    expectInPlace((await imported("p.parquet", await parquet(`ST_SetCRS(${METRES}, 'https://epsg.io/25832') AS geom`))).at);
    await expect(imported("p.parquet", await parquet(`ST_SetCRS(${METRES}, 'https://example.org/epsg.io/25832') AS geom`))).rejects.toMatchObject({ code: "malformed_file" });
  });

  it.each<[string, string]>([
    ["names a system nobody knows", `ST_SetCRS(${METRES}, 'nonsense')`],
    ["names a file", `ST_SetCRS(${METRES}, '+proj=utm +zone=32 +nadgrids=/etc/passwd')`],
    ["has a place that its system does not cover", "ST_SetCRS(ST_Point(1e30, 1e30), 'EPSG:25832')"],
  ])("a further geometry column that %s stays as it is, and is told of", async (_what, door) => {
    const plain = door.slice("ST_SetCRS(".length, door.lastIndexOf(", '"));
    const { table, at, assumed, skipped } = await imported("p.parquet", await parquet(`ST_SetCRS(${METRES}, 'EPSG:25832') AS shape, ${door} AS door, ST_SetCRS(${METRES}, 'srid:25832') AS gate`));
    expect(table.geometryColumn).toBe("shape");
    expectInPlace(at);
    expectInPlace(await placeOf(table.file, "gate"));
    expect(await placeOf(table.file, "door")).toEqual(plain === METRES ? [EAST, NORTH] : [1e30, 1e30]);
    expect([assumed, skipped]).toEqual([false, [{ layer: "p.parquet", imported: true, reason: 'the geometry in its column "door", which is not the one on the map, could not be turned to WGS 84 and keeps the numbers it has in the file' }]]);
  });

  it("each geometry column is turned by its own system, and the first one stays the first", async () => {
    const { table, at } = await imported("p.parquet", await parquet(`ST_SetCRS(${METRES}, 'EPSG:25832') AS shape, ST_SetCRS(ST_Point(9, 50), 'EPSG:4326') AS label, ST_SetCRS(${METRES}, 'srid:25832') AS door`));
    expect(table.geometryColumn).toBe("shape");
    expectInPlace(at);
    expect(await placeOf(table.file, "label")).toEqual([9, 50]);
    expectInPlace(await placeOf(table.file, "door"));
  });
});

describe("a GeoJSON that names its system", () => {
  const geojson = (crs: unknown, at: number[] = [EAST, NORTH]) => JSON.stringify({ type: "FeatureCollection", crs, features: [{ type: "Feature", properties: { a: 1 }, geometry: { type: "Point", coordinates: at } }] });
  const named = (name: string) => ({ type: "name", properties: { name } });
  const why = (reason: string) => ({ ...refused(""), message: `The file could not be read as geojson: ${reason}` });
  it.each<[string, unknown]>([
    ["behind the address of its page", named("epsg.io/25832")],
    ["behind the address of another page", named("www.spatialreference.org/ref/epsg/25832/")],
    ["in an object of the older kind", { type: "code", properties: { code: "EPSG:25832" } }],
    ["in one by its number alone", { type: "code", properties: { code: 25832, coordinate_order: [0, 1] } }],
  ])("%s lies in its place", async (_how, crs) => {
    const { at, assumed, skipped } = await imported("m.geojson", geojson(crs));
    expectInPlace(at);
    expect([assumed, skipped]).toEqual([false, []]);
  });
  it("by ArcGIS's number for Web Mercator lies in its place", async () => {
    const { at } = await imported("m.geojson", geojson(named("EPSG:102100"), [1492237.774, 6894699.801]));
    expect(at[0]).toBeCloseTo(13.405, 4);
    expect(at[1]).toBeCloseTo(52.52, 4);
  });
  it.each<[string, unknown, string]>([
    ["a number nobody gave out, behind an address", named("epsg.io/99999"), 'its "crs" names a coordinate system Dezfil does not know: "EPSG:99999". Name it by its EPSG number, such as "EPSG:25832", or remove the "crs" if the coordinates are longitude and latitude'],
    ["a link to a page", named("https://epsg.io/25832"), 'its coordinate system is a link: name it "EPSG:25832" in its place'],
    ["a link to another page", named("http://spatialreference.org/ref/epsg/25832/"), 'its coordinate system is a link: name it "EPSG:25832" in its place'],
    ["a link to an old list", named("http://www.opengis.net/gml/srs/epsg.xml#25832"), 'its coordinate system is a link: name it "EPSG:25832" in its place'],
    ["a link that says no number", { type: "link", properties: { href: "https://example.org/crs/7" } }, 'its coordinate system is a link, names a file, or is not clear. It has to be named itself, such as "EPSG:4326"'],
  ])("%s is refused in words", async (_what, crs, reason) => {
    await expect(imported("m.geojson", geojson(crs))).rejects.toMatchObject(why(reason));
  });
  it("one in EPSG:4326 that counts the order from the system's own has longitude first", async () => {
    expect(await imported("m.geojson", geojson({ type: "EPSG", properties: { code: 4326, coordinate_order: [1, 0] } }, [9, 50]))).toMatchObject({ at: [9, 50], skipped: [] });
  });
  it("one that turns the coordinates about is not taken for one that does not", async () => {
    await expect(imported("m.geojson", geojson({ type: "code", properties: { code: 25832, coordinate_order: [1, 0] } }, [NORTH, EAST]))).rejects.toMatchObject({ code: "malformed_file" });
  });
});

describe("a file that names no system and whose numbers are no degrees", () => {
  const geojson = (at: (number[] | null)[], more: object = {}) => JSON.stringify({ type: "FeatureCollection", ...more, features: at.map((coordinates, a) => ({ type: "Feature", properties: { a }, geometry: coordinates && { type: "Point", coordinates } })) });
  const utm = GRIDS[25832].map(([x, y]) => [x, y]);
  it.each<[string, () => Promise<string | Buffer>]>([
    ["m.geojson", async () => geojson(utm)],
    ["m.parquet", () => described(wkb())],
    ["n.parquet", () => parquet(`${METRES} AS geom`)],
  ])("is taken for WGS 84, which is told, and how to mend it: %s", async (name, content) => {
    const { assumed, skipped } = await imported(name, await content());
    expect(assumed).toBe(true);
    expect(skipped).toEqual([{ layer: name, imported: true, reason: UNNAMED }]);
  });
  it("takes the projection a person gives, and a refresh keeps it only for such numbers", async () => {
    const url = "https://files.example.org/m.geojson", at = async () => { const { file, geometryColumn } = getTableByName("m")!; return placeOf(file, geometryColumn!); };
    remote = Buffer.from(geojson(utm));
    await importFromUrl(testAccountScope(), url);
    await setGeometry(testAccountScope(), "m", geometryRevision(getTableByName("m")!), { format: "wkb", columns: ["geom"], epsg: 25832 });
    expectInPlace(await at());
    await refreshTable(testAccountScope(), "m");
    expectInPlace(await at());
    remote = Buffer.from(geojson([[9, 50]]));
    await expect(refreshTable(testAccountScope(), "m")).rejects.toMatchObject({ code: "geometry_choice_invalid", message: "The fresh source declares EPSG:4326. The saved projection cannot override it." });
    expectInPlace(await at());
  });
  it("a KML whose numbers are no degrees is told the same, and keeps the projection a person gives", async () => {
    const kml = (at: number[]) => Buffer.from(`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>k</name><Placemark><name>a</name><Point><coordinates>${at.join(",")}</coordinates></Point></Placemark></Document></kml>`);
    const at = async () => { const { file, geometryColumn } = getTableByName("k")!; return placeOf(file, geometryColumn!); };
    remote = kml([EAST, NORTH]);
    expect((await importFromUrl(testAccountScope(), "https://files.example.org/k.kml")).skipped).toEqual([{ layer: "k", imported: true, reason: UNNAMED }]);
    await setGeometry(testAccountScope(), "k", geometryRevision(getTableByName("k")!), { format: "wkb", columns: ["geom"], epsg: 25832 });
    await refreshTable(testAccountScope(), "k");
    expectInPlace(await at());
    remote = kml([9, 50]);
    await expect(refreshTable(testAccountScope(), "k")).rejects.toMatchObject({ code: "geometry_choice_invalid" });
  });
  it("a file that names WGS 84 stays declared, and is said to lie outside the world", async () => {
    const named = { crs: { type: "name", properties: { name: "urn:ogc:def:crs:OGC:1.3:CRS84" } } };
    expect(await imported("m.geojson", geojson(utm, named))).toMatchObject({ assumed: false, skipped: [{ layer: "m.geojson", imported: true, reason: "9 geometries lie outside the world, beyond longitude 180 or latitude 90" }] });
  });
  it("a file whose system asks for a grid where there is one is said to lie beside its place", async () => {
    const system = `GEOGCS["Local",DATUM["Local",SPHEROID["GRS 1980",6378137,298.257222101],EXTENSION["PROJ4_GRIDS","@null,@BETA2007.gsb"]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]`;
    const reason = 'its coordinate system names the shift grid "BETA2007.gsb", which Dezfil does not have: places can be some 150 m off';
    expect((await imported("m.geojson", geojson([[9, 50]], { crs: { type: "name", properties: { name: system } } }))).skipped).toEqual([{ layer: "m.geojson", imported: true, reason }]);
    expect((await imported("n.zip", buildZip([{ name: "n.prj", data: Buffer.from(system) }, ...await shapefile("ST_Point(9, 50)")]))).skipped).toEqual([{ layer: "n", imported: true, reason }]);
    expect((await imported("o.geojson", geojson([[9, 50]], { crs: { type: "name", properties: { name: system.replace(",@BETA2007.gsb", "") } } }))).skipped).toEqual([]);
  });
  it("a Shapefile without its projection file is told the same", async () => {
    expect(await imported("n.zip", buildZip(await shapefile(METRES)))).toMatchObject({ assumed: true, skipped: [{ layer: "n", imported: true, reason: UNNAMED }] });
  });
  it("one shape off the earth is counted, and the others stay where they are", async () => {
    expect(await imported("m.geojson", geojson([[9, 50], [171_174_473, 0], null]))).toMatchObject({ assumed: false, at: [9, 50], skipped: [{ reason: "1 of 3 rows has no geometry; 1 geometry lies outside the world, beyond longitude 180 or latitude 90" }] });
  });
  it("shapes over the world's edge and at a pole are on it", async () => {
    expect((await imported("m.geojson", geojson([[190, 0], [359.75, 10], [-180.00000000000014, -90.00000000000001]]))).skipped).toEqual([]);
  });
});
