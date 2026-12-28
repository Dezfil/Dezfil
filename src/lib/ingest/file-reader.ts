import type { DuckDBConnection } from "@duckdb/node-api";
import { createReadStream, createWriteStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, open, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { crsReferencesFile } from "@/lib/query/crs-policy.mjs";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import { fileAccountId, registerAccountFile, removeAccountFile } from "./file-ownership";
import { NO_DATES, notUtf8, shown, systemName } from "./engine-words";
import { lastOwnValue, MANY, type NamedSystems, notClear, ownMembers, ownValue, RefusedFile, requireNamedSystem, requireNamedSystems } from "./json-system";
import { kmlCounter, type KmlCount } from "./kml-count";
import { ingestScratchDir } from "./scratch";
import { pageOf } from "./shapefile-text";
import { ident, lit } from "./sql";

/**
 * Every file the engine's geospatial reader opens is opened here, and only as
 * the kind its name says. The reader knows some fifty kinds and tells them by
 * content; a file of another kind is refused before it is read.
 */
export type ReaderFormat = "geojson" | "shapefile" | "geopackage" | "kml";

/** The reader's names for each kind. ArcGIS's JSON and TopoJSON go by the same
 * file names as GeoJSON. */
const DRIVERS: Record<ReaderFormat, readonly string[]> = {
  geojson: ["GeoJSON", "ESRIJSON", "TopoJSON"],
  shapefile: ["ESRI Shapefile"],
  geopackage: ["GPKG"],
  kml: ["KML"],
};

/** The kinds that hold dates. */
type Dated = Exclude<ReaderFormat, "kml">;

export interface FileColumn { name: string; type: string }

/** The reader takes any file at all for the one kind it is given, and tells it
 * by its content where there are more: so a kind that stands alone is named
 * twice. */
function reading(file: string, drivers: readonly string[], ...rest: string[]): string {
  const kinds = drivers.length === 1 ? [...drivers, ...drivers] : drivers;
  return `ST_Read(${[lit(file), ...rest, `allowed_drivers := [${kinds.map(lit).join(", ")}]`].join(", ")})`;
}
/** The columns of a file as it is read. The reader may make another definition
 * of the one in the file, so what it says is looked over too. */
async function columnsOf(conn: DuckDBConnection, format: ReaderFormat, from: string): Promise<FileColumn[]> {
  const columns = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects().map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
  requireNamedSystems(format, columns);
  return columns;
}

/** The reader puts a number of its own before the columns of each row, and names
 * it so where the file has none for its rows. */
const MADE_UP = "OGC_FID", TAKEN = /^Binder Error: table "[^"\n]*" has duplicate column name "OGC_FID"/i;

/** What the reader gives of a file: the relation, its columns, and which of
 * them is a GeoPackage row's own number, or null where it has none. A file may
 * have a column by the name of the number that is made up. That number is left
 * out then, but in a JSON file, where it holds the ids of the features: there it
 * goes by another name. */
async function rowsAs(conn: DuckDBConnection, format: ReaderFormat, read: string): Promise<{ from: string; columns: FileColumn[]; number: string | null }> {
  try {
    const columns = await columnsOf(conn, format, read);
    return { from: read, columns, number: format === "geopackage" && columns[0].name !== MADE_UP ? columns[0].name : null };
  } catch (error) {
    if (!(error instanceof Error) || !TAKEN.test(error.message)) throw error;
    const made = ident(randomUUID()), from = `(SELECT * EXCLUDE (${made}) FROM ${read} AS r(${made}))`, columns = await columnsOf(conn, format, from);
    if (format !== "geojson") return { from, columns, number: null };
    let id = "fid";
    while (columns.some(({ name }) => name.toLowerCase() === id)) id += "_";
    return { from: `(SELECT * FROM ${read} AS r(${id}))`, columns: [{ name: id, type: "BIGINT" }, ...columns], number: null };
  }
}

/** The coordinate system in a column's type, GEOMETRY('<crs>'), or null for a
 * bare one. A definition may stand over several lines. */
export function crsFromType(columnType: string): string | null {
  const match = columnType.match(/^GEOMETRY\('(.+)'\)$/s);
  return match ? match[1].replaceAll("''", "'") : null;
}

/** The file as a relation, its columns, the one that numbers a GeoPackage's
 * rows, each system a JSON file names, and what the relation lacks, in words
 * for a person. Of a file with layers, one that
 * `fileLayers` named: the reader ends the process on a layer that is not there.
 * Read it to its end: a LIMIT over a file with dates is refused. */
export async function fileRelation(conn: DuckDBConnection, format: ReaderFormat, file: string, layer: string | null = null): Promise<{ from: string; columns: FileColumn[]; number: string | null; named: NamedSystems; missing: string[] }> {
  const named = format === "geojson" ? await requireNamedSystem(file) : { crs: [], spatialReference: [] };
  const page = format === "shapefile" ? await pageOf(file) : null;
  const read = reading(file, DRIVERS[format], ...(layer === null ? [] : [`layer := ${lit(layer)}`]), ...(page ? [`open_options := [${lit(`ENCODING=${page.encoding}`)}]`] : []));
  const { from: rows, columns, number } = await rowsAs(conn, format, read);
  const { from, missing } = format === "kml" ? { from: rows, missing: [] } : await datesAsWritten(conn, format, file, layer, rows, columns, number, page?.encoding);
  if (format === "geojson" || format === "geopackage") return { ...asKept(from, columns, number), number, named, missing };
  if (!page) return { from, columns, number, named, missing };
  return {
    from: `(SELECT ${columns.map(({ name, type }) => `${type === "VARCHAR" ? page.column(name) : ident(name)} AS ${ident(page.sign(name))}`).join(", ")} FROM ${from})`,
    columns: columns.map(({ name, type }) => ({ name: page.sign(name), type })), number, named, missing,
  };
}

/** What the reader calls the two systems that a GeoPackage has by its standard
 * for places on a plane and in degrees whose system nobody has named. */
const UNNAMED = /^GEOMETRY\('\{"\$schema":"[^"]*","type":"(?:EngineeringCRS","name":"Undefined Cartesian|GeographicCRS","name":"Undefined geographic) SRS"/;

/** The rows as they are kept. A text that is not UTF-8 is refused, which it has
 * to be in a JSON file and in a GeoPackage: nothing else asks for it, and what
 * is stored with such a text cannot be opened. A list is one text here, and an
 * object is kept as the text it is. And a geometry whose system is undefined
 * has none. */
function asKept(from: string, columns: FileColumn[], number: string | null): { from: string; columns: FileColumn[] } {
  const row = number === null ? "" : ` || ', in row ' || format('{:,}', ${ident(number)})`;
  const other = columns.flatMap(({ name, type }) => {
    const its = ident(name);
    if (UNNAMED.test(type)) return [`${its}::GEOMETRY AS ${its}`];
    return /^(?:VARCHAR|JSON)(?:\[\])*$/.test(type) ? [`CASE WHEN ${its} IS NULL OR TRY(decode(encode(${its}::VARCHAR))) IS NOT NULL THEN ${its}${type === "JSON" ? "::VARCHAR" : ""} ELSE error(${lit(notUtf8(name))}${row}) END AS ${its}`] : [];
  });
  return {
    from: other.length ? `(SELECT * REPLACE (${other.join(", ")}) FROM ${from})` : from,
    columns: columns.map(({ name, type }) => ({ name, type: UNNAMED.test(type) ? "GEOMETRY" : type === "JSON" ? "VARCHAR" : type })),
  };
}

/** The engine's words for a date or a time from the words in a file, or null
 * for a type the reader gets right. A year of two digits means here what it
 * means to the reader. The engine wants a zone right behind the time, and the
 * seconds written out. A GeoPackage may leave the zone out and means UTC. */
function fromWords({ name, type }: FileColumn): string | null {
  const word = ident(name), full = `regexp_replace(regexp_replace(${word}, '^\\s*([3-9]\\d[-/])', '19\\1'), '^\\s*([0-2]\\d[-/])', '20\\1')`;
  if (type === "DATE") return `TRY_CAST(${full} AS DATE)`;
  if (type !== "TIMESTAMP WITH TIME ZONE") return null;
  const zone = "(Z|[+-]\\d\\d(:?\\d\\d)?)", zoned = `regexp_replace(regexp_replace(${full}, '\\s*${zone}\\s*$', '\\1'), '([T ]\\d\\d?:\\d\\d)${zone}$', '\\1:00\\2')`;
  return `TRY_CAST(CASE WHEN regexp_matches(${full}, ':\\d\\d(\\.\\d*)?\\s*${zone}\\s*$') THEN ${zoned} ELSE TRY_CAST(${full} AS TIMESTAMP) || '+00' END AS TIMESTAMPTZ)`;
}

/** The reader gives a date before 1970 a day late, a time without the zone
 * that stood with it, and 1 January 1970 for a date a Shapefile leaves blank.
 * So these columns are read once more as words, and made into dates here. A
 * word that is no date to the engine stays what the reader makes of it, but
 * in a Shapefile, and is counted: one of nothing but noughts is a blank. */
async function datesAsWritten(conn: DuckDBConnection, format: Dated, file: string, layer: string | null, from: string, columns: FileColumn[], own: string | null, encoding?: string): Promise<{ from: string; missing: string[] }> {
  const dated = columns.flatMap((column) => { const value = fromWords(column); return value ? [{ name: column.name, value }] : []; });
  if (!dated.length) return { from, missing: [] };
  const folder = await scratchFor(file), here = randomUUID();
  const number = own === null ? "0" : ident(own);
  const dates = path.join(folder, "dates.parquet"), names = dated.map(({ name }) => name);
  // Every column of a GeoPackage is asked for, as the first reading does it: an
  // index that covers what is asked for gives the rows in an order of its own.
  // The number goes as text: the reader cuts one that is wider than the first.
  // So does what a date's cell holds: the reader has none for a word that is no
  // date at all, and it could not be counted.
  const held = names.map((name, i) => format === "geopackage" ? `${here} ${i}` : name);
  const words = format === "geopackage"
    ? await described(folder, path.resolve(file), `<SrcSQL>${xml(`SELECT CAST(${number} AS TEXT) AS ${ident(here)}, *, ${names.map((name, i) => `CAST(${ident(name)} AS TEXT) AS ${ident(held[i])}`).join(", ")} FROM ${ident(layer!)}`)}</SrcSQL>${asWords([...names, ...held])}<Field name="${here}" type="Integer64"/>`)
    : await inWords(conn, format, path.resolve(file), folder, names, encoding);
  try {
    // The reader's number is not asked for, and a date may stand under its name.
    await conn.run(`COPY (SELECT ${format === "geopackage" ? ident(here) : "0"} AS here, ${dated.map(({ value }, i) => `${value} AS d${i}, ${value} IS NULL AND regexp_matches(${ident(held[i])}, '[1-9A-Za-z]') AS n${i}`).join(", ")} FROM ${words} AS w(${ident(randomUUID())})) TO ${lit(dates)} (FORMAT PARQUET)`);
  } catch (error) {
    // A column without a name cannot be asked for.
    throw error instanceof Error && error.message.startsWith("Binder Error") ? new Error(NO_DATES) : error;
  }
  // Row beside row: both readings go through the file from its start to its
  // end. This holds that they gave the same number of rows, and the same row
  // where it has a number.
  const exact = dated.map(({ name }, i) => `CASE WHEN r.${ident(here)} = d.here THEN ${format === "shapefile" ? `d.d${i}` : `coalesce(d.d${i}, r.${ident(name)})`} ELSE error(${lit(NO_DATES)}) END AS ${ident(name)}`);
  const [none] = (await conn.runAndReadAll(`SELECT ${dated.map((_, i) => `count(*) FILTER (WHERE n${i})`).join(", ")} FROM read_parquet(${lit(dates)})`)).getRows();
  return {
    from: `(SELECT r.* EXCLUDE (${ident(here)}) REPLACE (${exact.join(", ")}) FROM (SELECT *, ${number} AS ${ident(here)} FROM ${from}) r POSITIONAL JOIN read_parquet(${lit(dates)}) d)`,
    missing: dated.flatMap(({ name }, i) => Number(none[i]) ? [`${Number(none[i]).toLocaleString("en-US")} of the dates in ${shown(name)} cannot be read, ${format === "shapefile" ? "and came as none" : "and may be wrong or missing"}`] : []),
  };
}

/** The named columns of a described file, as words, and no geometry. */
const asWords = (names: string[]) => `<GeometryType>wkbNone</GeometryType>${names.map((name) => `<Field name="${xml(name)}" src="${xml(name)}" type="String"/>`).join("")}`;

/** A GeoJSON or a Shapefile once more, with the named columns as words. */
async function inWords(conn: DuckDBConnection, format: "geojson" | "shapefile", file: string, folder: string, names: string[], encoding?: string): Promise<string> {
  let source = file, layer = path.parse(file).name;
  if (format === "geojson") {
    const kind = await kindOf(conn, file);
    if (kind === "GeoJSON") return reading(file, [kind], "open_options := ['DATE_AS_STRING=YES']");
    if (kind === "TopoJSON") {
      // Its layer goes by a name of its own, which the reader tells of a copy.
      const before = ROOT.exec(await headOf(file, 6000))![0];
      source = path.join(folder, "copy.json");
      await copyBehind(`${before}"type":"Topology",${ROOM}`, file, before.length, source);
      const [found] = (await conn.runAndReadAll(`SELECT layers[1].name AS name FROM ST_Read_Meta(${lit(source)})`)).getRowObjects();
      layer = String(found?.name);
    }
    source = `${kind}:${source}`;
  }
  // The other kinds have no option for it. For a GeoJSON the source names the
  // one kind it may be taken for.
  return described(folder, source, `<SrcLayer>${xml(layer)}</SrcLayer>${encoded(encoding)}${asWords(names)}`);
}

/** What a GeoPackage answers to a question of ours, as a relation. The reader
 * asks it, read-only. A question it cannot answer has no rows. */
export async function geopackageAnswer(file: string, question: string): Promise<string> {
  return described(await scratchFor(file), path.resolve(file), `<SrcSQL>${xml(question)}</SrcSQL>`);
}

/** A file as a description of ours has the reader see it. */
async function described(folder: string, source: string, what: string): Promise<string> {
  return reading(await describe(folder, source, what), ["OGR_VRT"]);
}
async function describe(folder: string, source: string, what: string): Promise<string> {
  const description = path.join(folder, "description.vrt");
  await writeFile(description, `<OGRVRTDataSource><OGRVRTLayer name="described"><SrcDataSource relativeToVRT="0">${xml(source)}</SrcDataSource>${what}</OGRVRTLayer></OGRVRTDataSource>`);
  return description;
}
const encoded = (encoding?: string) => encoding ? `<OpenOptions><OOI key="ENCODING">${encoding}</OOI></OpenOptions>` : "";
/** A scratch folder for one reading of a file. It goes with the operation. */
export async function scratchFor(file: string): Promise<string> {
  const folder = path.join(ingestScratchDir(), randomUUID());
  // The folder is the account's for as long as it is there, as the file is.
  const owner = fileAccountId(file) ?? fileAccountId(path.dirname(file));
  if (owner) registerAccountFile(owner, folder, true);
  await mkdir(folder, { recursive: true });
  currentTrustedOperation()?.defer(() => removeAccountFile(folder, { recursive: true, force: true }));
  return folder;
}

/** Every sign but the plainest by its number: the reader drops white space
 * around a name. */
const xml = (text: string) => text.replace(/[^\w./-]/gu, (sign) => `&#${sign.codePointAt(0)};`);

/** Which of the kinds that go by a GeoJSON's names the reader takes the file
 * for. An ArcGIS JSON has no column that is asked for here so far: its times
 * have no zone. */
async function kindOf(conn: DuckDBConnection, file: string): Promise<string> {
  for (const kind of DRIVERS.geojson.slice(0, -1)) {
    try { await rowsAs(conn, "geojson", reading(file, [kind])); return kind; } catch { /* another one */ }
  }
  return DRIVERS.geojson.at(-1)!;
}

/** What a `crs` says that names no system, and what files call WGS 84. The
 * reader knows only some of these. A name is held against them as a whole. */
const NONE = new Set(["", "0", "false", "n/a", "na", "nan", "nil", "none", "null", "undefined", "unknown"]);
const WGS84 = new Set(["epsg:4326", "epsg::4326", "epsg4326", "epsg 4326", "4326", "epsg.io/4326", "esri:4326", "crs84", "ogc:crs84", "ogc:1.3:crs84", "urn:ogc:def:crs:epsg::4326", "urn:ogc:def:crs:ogc:1.3:crs84", "urn:ogc:def:crs:ogc:1.3:crs:84", "crs:84", "epsg:4326 (wgs 84)", "+init=epsg:4326", "srid=4326",
  "wgs84", "wgs 84", "wgs-84", "wgs_84", "wgs1984", "wgs 1984", "wgs-1984", "wgs_1984", "gcs_wgs_84", "gcs_wgs_1984", "world geodetic system 1984",
  // In decimal degrees, and by the name the OGC has for it.
  "wgs84(dd)", "wgs84 (dd)", "wgs 84 (dd)", "wgs 84 (crs84)",
  // A GeoJSON and a Parquet file have longitude first, whatever the word.
  "geographic", "latlong", "longlat", "lonlat", "lon/lat"]);
const nameIn = (names: ReadonlySet<string>, said: string) => names.has(systemName(said).trim().toLowerCase());
export const namesNoSystem = (said: string) => nameIn(NONE, said);
export const namesWgs84 = (said: string) => nameIn(WGS84, said);

/** The coordinate system of a JSON file's shapes, as the engine names it, or
 * empty where the file names none and its format does not say what is meant
 * then. A GeoJSON that is not `named` means WGS 84. The reader is `told` of it
 * by a GeoJSON whose own `crs` it can read, and by an ArcGIS JSON with an EPSG
 * number. Of a `crs` it cannot read it says nothing, and takes the file for
 * WGS 84. */
export async function jsonSystem(conn: DuckDBConnection, file: string, told: string | null, named: NamedSystems, columns: FileColumn[]): Promise<{ crs: string; named: boolean }> {
  const said = await ownMember(file, "crs"), own = said === null || namesNoSystem(said) ? null : said;
  // Asking for the kind opens the file once more.
  const arcgis = own === null && (told === null || told.startsWith("{") || named.spatialReference.length > 0) && await kindOf(conn, file) === "ESRIJSON";
  if (arcgis) {
    const crs = await arcgisSystem(conn, file, told, named.spatialReference);
    return { crs, named: crs !== "" };
  }
  const system = own !== null ? await systemOf(conn, file, own) : told ?? "";
  // A column by that name holds what it likes.
  if (!columns.some(({ name }) => /^crs$/i.test(name))) await onlySystem("crs", system, named.crs, async (one) => namesNoSystem(one) ? null : one === own ? system : systemOf(conn, file, one));
  return { crs: system, named: own !== null };
}

/** What a member of a file's root object says, also far behind its features. */
export async function ownMember(file: string, name: string): Promise<string | null> {
  return ownValue(await headOf(file, 1_000_000), name) ?? lastOwnValue(await tailOf(file, 1_000_000), name);
}

/** The system of the file, where none that is named inside it is another one. */
async function onlySystem(member: string, system: string, named: string[], systemIn: (said: string) => Promise<string | null>): Promise<string> {
  if (named.length > MANY) throw new RefusedFile("it names more than one coordinate system");
  const degrees = (crs: string) => crs === "" || /^(?:EPSG:(?:4326|4979)|OGC:CRS84h?)$/i.test(crs);
  for (const said of named) {
    const inside = await systemIn(said);
    if (inside !== null && inside !== system && !(degrees(inside) && degrees(system)))
      throw new RefusedFile(`the coordinate system ${shown(member === "crs" ? systemName(said) : referenceName(said))} is named inside the file, and not for the file as a whole: name it once, in a "${member}" at the start of the file`);
  }
  return system;
}

const unknownSystem = (member: string, said: string) => new RefusedFile(`its "${member}" names a coordinate system Dezfil does not know: ${shown(systemName(said))}. Name it by its EPSG number, such as "EPSG:25832", or remove the "${member}" if the coordinates are longitude and latitude`);

/** The EPSG number in a name the reader does not know: behind the address of a
 * page about it, ArcGIS's own for Web Mercator, and in an object of the kind
 * that older files have, but where that turns the coordinates about. */
function numberIn(said: string): string | null {
  const name = systemName(said).trim(), [, number] = /^(?:www\.)?(?:epsg\.io|spatialreference\.org\/ref\/epsg)\/(\d{4,6})\/?$/i.exec(name) ?? [];
  if (number) return number;
  if (/^(?:EPSG|ESRI):+102100$/i.test(name)) return "3857";
  const { type, properties } = referenceOf(said) as { type?: unknown; properties?: { code?: unknown; coordinate_order?: unknown } | null };
  if (!/^code$/i.test(String(type)) || !/^(?:0,1)?$/.test(String(properties?.coordinate_order ?? ""))) return null;
  return /^(?:EPSG:+)?([1-9]\d{3,5})$/i.exec(String(properties?.code))?.[1] ?? null;
}

/** What the reader makes of a `crs`, asked with a file of its own. */
async function systemOf(conn: DuckDBConnection, file: string, said: string): Promise<string> {
  if (namesWgs84(said)) return "EPSG:4326";
  const number = numberIn(said);
  if (number !== null) return systemOf(conn, file, `"EPSG:${number}"`);
  const question = path.join(await scratchFor(file), "system.geojson");
  await writeFile(question, `{"type":"FeatureCollection","crs":${said.startsWith('"') ? `{"type":"name","properties":{"name":${said}}}` : said},"features":[{"type":"Feature","properties":{"a":1},"geometry":{"type":"Point","coordinates":[0,0,0]}}]}`, "latin1");
  // The reader takes no plain text for a system, so the look over the file has
  // passed it by.
  await requireNamedSystem(question);
  const system = crsFromType((await columnsOf(conn, "geojson", reading(question, ["GeoJSON"]))).find(({ type }) => type.startsWith("GEOMETRY"))!.type);
  // The reader takes a point with a height for EPSG:4979 where it knows no system.
  if (system && (system !== "EPSG:4979" || /\b4979\b/.test(said))) return system;
  // One of no kind the reader knows is shown as it is written, whatever its name.
  throw unknownSystem("crs", said.startsWith("{") && !/"type"\s*:\s*"(?:name|epsg|ogc")/i.test(said) ? JSON.stringify(said) : said);
}

/** The system of an ArcGIS JSON: the file's own, or else the one its shapes
 * name. The reader does not see those. For a number that is not EPSG's it gives
 * a definition, and here the system goes by the number. */
async function arcgisSystem(conn: DuckDBConnection, file: string, told: string | null, named: string[]): Promise<string> {
  const byNumber = async (said: string | null, crs: string | null) => crs === null || crs.startsWith("{") && numbersIn(referenceOf(said)).length ? arcgisNumber(conn, said) : crs;
  const systemIn = async (said: string) => {
    const question = path.join(await scratchFor(file), "system.json");
    await writeFile(question, `{"displayFieldName":"","geometryType":"esriGeometryPoint","spatialReference":${said},"fields":[{"name":"a","type":"esriFieldTypeInteger"}],"features":[{"attributes":{"a":1},"geometry":{"x":0,"y":0}}]}`, "latin1");
    return byNumber(said, crsFromType((await columnsOf(conn, "geojson", reading(question, ["ESRIJSON"]))).find(({ type }) => type.startsWith("GEOMETRY"))!.type));
  };
  let own = await ownMember(file, "spatialReference"), system = await byNumber(own, told);
  for (const said of named.slice(0, MANY)) if (system === null) [own, system] = [said, await systemIn(said)];
  // ArcGIS has a number of its own for a system, and names EPSG's beside it or not.
  const numbers = numbersIn(referenceOf(own));
  return onlySystem("spatialReference", system ?? "", named, async (said) => numbersIn(referenceOf(said)).some((number) => numbers.includes(number)) ? system : systemIn(said));
}
const referenceOf = (said: string | null): Record<string, unknown> => { try { return Object(JSON.parse(said ?? "{}")); } catch { return {}; } };
const numbersIn = ({ latestWkid, wkid }: Record<string, unknown>) => [latestWkid, wkid].map(String).filter((number) => /^[1-9]\d{0,6}$/.test(number));
const referenceName = (said: string) => String(numbersIn(referenceOf(said)).at(-1) ?? referenceOf(said).wkt);

/** A system by the number ArcGIS has for it, or null where none is named. */
async function arcgisNumber(conn: DuckDBConnection, said: string | null): Promise<string | null> {
  const reference = referenceOf(said), numbers = numbersIn(reference);
  for (const number of numbers) {
    // ArcGIS's own number for Web Mercator.
    if (number === "102100") return "EPSG:3857";
    try {
      await conn.runAndReadAll(`SELECT ST_Transform(ST_Point(0, 0), 'ESRI:${number}', 'EPSG:4326', always_xy := true)`);
      return `ESRI:${number}`;
    } catch { currentTrustedOperation()?.assertCanCommit(); }
  }
  if (numbers.length || reference.wkt) throw unknownSystem("spatialReference", JSON.stringify(numbers.at(-1) ?? reference.wkt));
  return null;
}

/** Room for all the reader looks at to tell the kind of a file. */
const ROOM = " ".repeat(16 * 1024);
/** The start of a KML as `prepareKml` writes it: a mark the reader knows KML
 * by, and the room. */
const KML_START = `<!--<kml-->${ROOM}`;
const XML_DECLARATION = /^(?:\xef\xbb\xbf)?(?:<\?xml(?:\s+(?:version|encoding|standalone)\s*=\s*(?:"[\w.:-]*"|'[\w.:-]*'))*\s*\?>)?/;

const STARTS: Record<Exclude<ReaderFormat, "geojson">, (head: string) => boolean> = {
  shapefile: (head) => head.startsWith("\x00\x00\x27\x0a"),
  geopackage: (head) => head.startsWith("SQLite format 3\x00"),
  kml: (head) => head.startsWith(KML_START, XML_DECLARATION.exec(head)![0].length),
};

/** The first bytes of a file, a sign each. */
export async function headOf(file: string, bytes: number): Promise<string> {
  const handle = await open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(bytes), 0, bytes, 0);
    return buffer.toString("latin1", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The last bytes before `end`, or of the whole file, where more than that
 * stand there, a sign each. */
export async function tailOf(file: string, bytes: number, end?: number): Promise<string> {
  const handle = await open(file, "r");
  try {
    const to = end ?? (await handle.stat()).size;
    if (to <= bytes) return "";
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(bytes), 0, bytes, to - bytes);
    return buffer.toString("latin1", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** A copy of a file from `from` on, behind a start of its own. It ends with
 * the operation it is made for. `see` is shown each piece of the file. */
async function copyBehind(start: string, file: string, from: number, copy: string, see: (piece: Buffer) => void = () => {}): Promise<void> {
  try {
    await pipeline(async function* () {
      yield Buffer.from(start, "latin1");
      for await (const piece of createReadStream(file, { start: from }) as AsyncIterable<Buffer>) {
        see(piece);
        yield piece;
      }
    }, createWriteStream(copy), { signal: currentTrustedOperation()?.signal });
  } catch (error) {
    currentTrustedOperation()?.assertCanCommit();
    throw error;
  }
}

/** A KML's text may hold anything before its root and after it, so its kind
 * cannot be told from its first bytes. This copy leaves the reader no other
 * kind to take it for, and the KML reader then holds the whole text to its
 * own rules. The XML declaration, which must come first, stays first. What the
 * file holds is counted on the way. */
export async function prepareKml(file: string, copy: string): Promise<KmlCount> {
  const declaration = XML_DECLARATION.exec(await headOf(file, 1024))![0], { see, found } = kmlCounter();
  await copyBehind(declaration + KML_START, file, declaration.length, copy, see);
  return found();
}

/** What stands before the members of a JSON's root object. */
const ROOT = /^(?:\xef\xbb\xbf)?[\s\x1e]*\{/;
/** The start of an object as `prepareGeojson` writes it: a type the reader
 * knows GeoJSON by and then none, so that only the file's own type counts,
 * and room for all the reader looks at to tell the kind. With an empty list
 * of features the reader takes the file's own list feature by feature, and
 * does not hold the whole file at once. */
const GEOJSON_START = (list: boolean) => `"type":"Feature","type":null,${list ? '"features":[],' : ""}${ROOM}`;
/** The members the reader knows JSON-FG by. It looks for them in the first
 * 6,000 bytes, or 1,000,000 where the file begins with properties, and does
 * not ask where they stand: a property's name does it. Every search here is
 * over in one pass, whatever a file's text says. */
const FG_MEMBER = /"coordRefSys"\s*:|"featureType"\s*:\s*"|"place"\s*:\s*\{\s*"(?:type|coordinates)"\s*:|"time"\s*:\s*\{\s*"(?:date|timestamp|interval)"\s*:/;
const FG_LIST = /"conformsTo"\s*:\s*\[/, FG_ENTRY = /"(?:\[ogc-json-fg-1-0\.1:core\]|http:\/\/www\.opengis\.net\/spec\/json-fg-1\/0\.1)"/;
function hasFgMember(head: string): boolean {
  const list = head.search(FG_LIST);
  return FG_MEMBER.test(head) || list >= 0 && FG_ENTRY.test(head.slice(list));
}
/** A shape of JSON-FG's, which stands beside the geometry. */
const PLACED = /"place"\s*:\s*\{\s*(?:"type"\s*:\s*"(?:Multi)?(?:Point|LineString|Polygon|Polyhedron|Prism|Curve|Surface|GeometryCollection|CircularString|CompoundCurve|CurvePolygon)"|"coordinates")/;

/** The `features` member of a file's root object: the start of its list. Null
 * where the head holds none. A collection whose list begins further on is
 * read all the same, but held whole. */
function ownFeatures(head: string): string | null {
  for (const at of ownMembers(head, "features")) {
    const list = /^\s*:\s*\[\s*\]?/.exec(head.slice(at, at + 1024));
    if (list) return list[0];
  }
  return null;
}

/** A shape or a feature, in whatever object holds it. */
const HELD = /"type"\s*:\s*"(?:Feature(?:Collection)?|(?:Multi)?(?:Point|LineString|Polygon)|GeometryCollection)"/;

/** What a GeoJSON with one of JSON-FG's names near its start holds: `placed`
 * tells of shapes a GeoJSON has no place for, `empty` of a file whose own list
 * of features is empty. */
export interface Named { placed: boolean; empty: boolean }

/** The start of a file up to its root object's first member, where a member
 * near it has one of JSON-FG's names, as a property may, or, if that is `asked`
 * for, where an object that is no GeoJSON holds one. */
async function startOf(file: string, asked: boolean): Promise<{ before: string; features: string | null } | null> {
  const head = await headOf(file, 1_000_000), before = ROOT.exec(head.slice(0, 1024))?.[0];
  if (!before) return null;
  const near = /^\s*"properties"\s*:\s*\{/.test(head.slice(before.length)) ? head : head.slice(0, 6000);
  return hasFgMember(near) || asked && HELD.test(near) && ownValue(near, "type") === null ? { before, features: ownFeatures(head) } : null;
}
/** The end of what was read, with the next piece behind it: a shape may stand
 * over the end of a piece. */
const onto = (last: string, piece: Buffer) => last.slice(-256) + piece.toString("latin1");

/** The reader takes some files that are GeoJSON for none: lines whose members
 * have names of JSON-FG's, and an object that holds the features inside another
 * one. This copy is taken for GeoJSON. Null for a file that is neither, which
 * the reader refuses for what it is, and for one that begins with no object. */
export async function prepareGeojson(file: string, copy: string): Promise<Named | null> {
  const start = await startOf(file, true);
  if (!start) return null;
  const { before, features } = start;
  let placed = false, last = "";
  await copyBehind(before + GEOJSON_START(features !== null), file, before.length, copy, (piece) => {
    last = onto(last, piece);
    placed ||= PLACED.test(last);
  });
  return { placed, empty: !!features?.endsWith("]") };
}
/** The same of a file as it is, or null for one without JSON-FG's names. */
export async function namedGeojson(file: string): Promise<Named | null> {
  const start = await startOf(file, false);
  if (!start) return null;
  let placed = false, last = "";
  for await (const piece of createReadStream(file, { signal: currentTrustedOperation()?.signal }) as AsyncIterable<Buffer>) {
    last = onto(last, piece);
    if (PLACED.test(last)) { placed = true; break; }
  }
  return { placed, empty: !!start.features?.endsWith("]") };
}

/** The reader takes a text beside a Shapefile or in a GeoPackage for WKT, which
 * begins with a word and a bracket, and for nothing else. */
const namesItself = (definition: string) => !/^\s*\w+\s*[[(]/.test(definition) || !crsReferencesFile(definition, true);
/** More than the longest definition the reader takes, and room for all of a file's. */
const DEFINITION = 100_001, DEFINITIONS = 32 * 1024 * 1024;

/** A Shapefile's projection file, under both of the names the reader looks for.
 * It puts the lines together, each of them up to a null. */
async function definitionsBeside(shp: string): Promise<string[]> {
  const texts: string[] = [];
  for (const ending of ["prj", "PRJ"]) {
    const text = await headOf(shp.slice(0, -ending.length) + ending, DEFINITION).catch((error: NodeJS.ErrnoException) => error.code === "ENOENT" ? "" : null);
    if (text === null || text.length === DEFINITION) throw notClear("shapefile");
    texts.push(Buffer.from(text.replace(/^\xef\xbb\xbf|\0[^\r\n]*|[\r\n]/g, ""), "latin1").toString());
  }
  return texts;
}

/** The definitions in a GeoPackage, or null where the reader takes it for none.
 * Only a plain table says the same each time it is asked, and an index may
 * hold a definition of its own. */
async function definitionsIn(conn: DuckDBConnection, file: string): Promise<string[] | null> {
  const ask = async (sql: string) => (await conn.runAndReadAll(sql)).getRowObjects();
  const table = "gpkg_spatial_ref_sys", columns = `pragma_table_xinfo('${table}')`;
  const [found] = await ask(`SELECT * FROM ${await geopackageAnswer(file, `SELECT count(*) AS plain, (SELECT count(*) FROM ${columns} WHERE lower(name) = 'definition_12_063') AS second,
    (SELECT count(*) FROM ${columns} WHERE hidden) + (SELECT count(*) FROM pragma_index_list('${table}') l, pragma_index_info(l.name) i WHERE coalesce(i.name, 'definition') LIKE 'definition%') AS odd
    FROM sqlite_master WHERE lower(name) = '${table}' AND type = 'table' AND rootpage > 0`)}`);
  if (!found) return null;
  if (Number(found.plain) !== 1 || Number(found.odd)) throw notClear("geopackage");
  // The last row says that all of them came.
  const texts = await geopackageAnswer(file, ["definition", ...(Number(found.second) ? ["definition_12_063"] : [])]
    .map((column) => `SELECT substr(CAST(${column} AS TEXT), 1, ${DEFINITION}) AS text FROM ${table} WHERE ${column} IS NOT NULL UNION ALL `).join("") + "SELECT NULL");
  const damaged = new RefusedFile(`it is damaged: its table of coordinate systems, "${table}", cannot be read`);
  // An answer without one row has no column.
  const [all] = await ask(`SELECT count(*) - count(text) AS ends, coalesce(sum(strlen(text)), 0) AS size FROM ${texts}`)
    .catch((error: Error) => { throw error.message.startsWith("Binder Error") ? damaged : error; });
  if (Number(all.ends) !== 1) throw damaged;
  if (Number(all.size) > DEFINITIONS) throw notClear("geopackage");
  return (await ask(`SELECT DISTINCT text FROM ${texts} WHERE text IS NOT NULL`)).map(({ text }) => String(text));
}

/** What the reader says a file holds, or null where it is not of its kind.
 * Its metadata function takes no list of kinds: the first bytes stand in for
 * one, and the kind it names is compared as well. */
export async function fileLayers(conn: DuckDBConnection, format: Exclude<ReaderFormat, "geojson">, file: string): Promise<unknown | null> {
  if (!STARTS[format](await headOf(file, KML_START.length + 1024))) return null;
  const definitions = format === "shapefile" ? await definitionsBeside(file) : format === "geopackage" ? await definitionsIn(conn, file) : [];
  if (!definitions) return null;
  if (!definitions.every(namesItself)) throw notClear(format);
  // The names of the columns are among what it says, and have to be text to it.
  const page = format === "shapefile" ? await pageOf(file) : null;
  const asked = page ? await describe(await scratchFor(file), path.resolve(file), `<SrcLayer>${xml(path.parse(file).name)}</SrcLayer>${encoded(page.encoding)}`) : file;
  const read = await conn.runAndReadAll(`SELECT * FROM ST_Read_Meta(${lit(asked)})`);
  const [found] = read.getRowObjects() as Record<string, unknown>[];
  return found && (page ? ["OGR_VRT"] : DRIVERS[format]).includes(String(found.driver_short_name)) ? found.layers : null;
}
