import type { DuckDBConnection } from "@duckdb/node-api";
import { createReadStream, createWriteStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, open, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { crsReferencesFile } from "@/lib/query/crs-policy";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import { fileAccountId, registerAccountFile, removeAccountFile } from "./file-ownership";
import { notClear, requireNamedSystem, requireNamedSystems } from "./json-system";
import { ingestScratchDir } from "./scratch";
import { ident, lit } from "./sql";

/**
 * Every file the engine's geospatial reader opens is opened here, and only as
 * the kind its name says. The reader knows some fifty kinds and tells them by
 * content; a file of another kind is refused before it is read.
 */
export type ReaderFormat = "geojson" | "shapefile" | "geopackage" | "kml";

/** The reader's names for each kind. GeoJSON comes whole or one feature per
 * line, and ArcGIS's JSON and TopoJSON go by the same file names. */
const DRIVERS: Record<ReaderFormat, readonly string[]> = {
  geojson: ["GeoJSON", "GeoJSONSeq", "ESRIJSON", "TopoJSON"],
  shapefile: ["ESRI Shapefile"],
  geopackage: ["GPKG"],
  kml: ["KML"],
};

/** What a person is told of a file the reader does not take. The engine's own
 * words carry the file's place on the server and the statement that read it. */
export const UNREADABLE = "the file is not readable as a spatial dataset";

const NO_DATES = "its dates cannot be read";
/** The kinds that hold dates. */
type Dated = Exclude<ReaderFormat, "kml">;

export interface FileColumn { name: string; type: string }

function reading(file: string, drivers: readonly string[], ...rest: string[]): string {
  return `ST_Read(${[lit(file), ...rest, `allowed_drivers := [${drivers.map(lit).join(", ")}]`].join(", ")})`;
}
/** The columns of a file as it is read. The reader may make another definition
 * of the one in the file, so what it says is looked over too. */
async function columnsOf(conn: DuckDBConnection, format: ReaderFormat, from: string): Promise<FileColumn[]> {
  const columns = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects().map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
  requireNamedSystems(format, columns);
  return columns;
}

/** The file as a relation, and its columns. Of a file with layers, one that
 * `fileLayers` named: the reader ends the process on a layer that is not
 * there. Read it to its end: a LIMIT over a file with dates is refused. */
export async function fileRelation(conn: DuckDBConnection, format: ReaderFormat, file: string, layer: string | null = null): Promise<{ from: string; columns: FileColumn[] }> {
  if (format === "geojson") await requireNamedSystem(file);
  const from = reading(file, DRIVERS[format], ...(layer === null ? [] : [`layer := ${lit(layer)}`]));
  const columns = await columnsOf(conn, format, from);
  return { from: format === "kml" ? from : await datesAsWritten(conn, format, file, layer, from, columns), columns };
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
 * in a Shapefile. */
async function datesAsWritten(conn: DuckDBConnection, format: Dated, file: string, layer: string | null, from: string, columns: FileColumn[]): Promise<string> {
  const dated = columns.flatMap((column) => { const value = fromWords(column); return value ? [{ name: column.name, value }] : []; });
  if (!dated.length) return from;
  const folder = await scratchFor(file), here = randomUUID();
  // A row's own number, where a file has one. The reader's name for a number
  // it makes up says that there may be none.
  const number = format === "geopackage" && columns[0].name !== "OGC_FID" ? ident(columns[0].name) : "0";
  const dates = path.join(folder, "dates.parquet"), names = dated.map(({ name }) => name);
  // Every column of a GeoPackage is asked for, as the first reading does it: an
  // index that covers what is asked for gives the rows in an order of its own.
  // The number goes as text: the reader cuts one that is wider than the first.
  const words = format === "geopackage"
    ? await described(folder, path.resolve(file), `<SrcSQL>${xml(`SELECT CAST(${number} AS TEXT) AS ${ident(here)}, * FROM ${ident(layer!)}`)}</SrcSQL>${asWords(names)}<Field name="${here}" type="Integer64"/>`)
    : await inWords(conn, format, path.resolve(file), folder, names);
  try {
    await conn.run(`COPY (SELECT ${format === "geopackage" ? ident(here) : "0"} AS here, ${dated.map(({ value }, i) => `${value} AS d${i}`).join(", ")} FROM ${words}) TO ${lit(dates)} (FORMAT PARQUET)`);
  } catch (error) {
    // A column without a name cannot be asked for.
    throw error instanceof Error && error.message.startsWith("Binder Error") ? new Error(NO_DATES) : error;
  }
  // Row beside row: both readings go through the file from its start to its
  // end. This holds that they gave the same number of rows, and the same row
  // where it has a number.
  const exact = dated.map(({ name }, i) => `CASE WHEN r.${ident(here)} = d.here THEN ${format === "shapefile" ? `d.d${i}` : `coalesce(d.d${i}, r.${ident(name)})`} ELSE error(${lit(NO_DATES)}) END AS ${ident(name)}`);
  return `(SELECT r.* EXCLUDE (${ident(here)}) REPLACE (${exact.join(", ")}) FROM (SELECT *, ${number} AS ${ident(here)} FROM ${from}) r POSITIONAL JOIN read_parquet(${lit(dates)}) d)`;
}

/** The named columns of a described file, as words, and no geometry. */
const asWords = (names: string[]) => `<GeometryType>wkbNone</GeometryType>${names.map((name) => `<Field name="${xml(name)}" src="${xml(name)}" type="String"/>`).join("")}`;

/** A GeoJSON or a Shapefile once more, with the named columns as words. */
async function inWords(conn: DuckDBConnection, format: "geojson" | "shapefile", file: string, folder: string, names: string[]): Promise<string> {
  let source = file, layer = path.parse(file).name;
  if (format === "geojson") {
    const lines = await linesInWords(conn, file, names);
    if (lines) return lines;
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
  return described(folder, source, `<SrcLayer>${xml(layer)}</SrcLayer>${asWords(names)}`);
}

/** What a GeoPackage answers to a question of ours, as a relation. The reader
 * asks it, read-only. A question it cannot answer has no rows. */
export async function geopackageAnswer(file: string, question: string): Promise<string> {
  return described(await scratchFor(file), path.resolve(file), `<SrcSQL>${xml(question)}</SrcSQL>`);
}

/** A file as a description of ours has the reader see it. */
async function described(folder: string, source: string, what: string): Promise<string> {
  const description = path.join(folder, "description.vrt");
  await writeFile(description, `<OGRVRTDataSource><OGRVRTLayer name="described"><SrcDataSource relativeToVRT="0">${xml(source)}</SrcDataSource>${what}</OGRVRTLayer></OGRVRTDataSource>`);
  return reading(description, ["OGR_VRT"]);
}
/** A scratch folder for one reading of a file. It goes with the operation. */
async function scratchFor(file: string): Promise<string> {
  const folder = path.join(ingestScratchDir(), randomUUID());
  // The folder is the account's for as long as it is there, as the file is.
  const owner = fileAccountId(file) ?? fileAccountId(path.dirname(file));
  if (owner) registerAccountFile(owner, folder, true);
  await mkdir(folder, { recursive: true });
  currentTrustedOperation()?.defer(() => removeAccountFile(folder, { recursive: true, force: true }));
  return folder;
}

/** A file with a feature on each line, by the engine's own JSON reader: the
 * geospatial one takes the memory for the whole file each time it reads one.
 * Null where the two may differ: a line that is no plain feature, a name that
 * stands in it twice in whatever letter case, and a column whose name is not in
 * the file. The rows come in the order of the lines, as the engine's
 * `preserve_insertion_order` has it, which must stay on. */
async function linesInWords(conn: DuckDBConnection, file: string, names: string[]): Promise<string | null> {
  const lines = `(SELECT json AS line, json->'properties' AS given FROM read_ndjson_objects(${lit(file)}))`;
  const words = names.map((name) => `given->>${lit(`/${name.replace(/~/g, "~0").replace(/\//g, "~1")}`)}`);
  const once = (members: string) => `len(json_keys(${members})) = len(list_distinct(list_transform(json_keys(${members}), lambda name: lower(name))))`;
  try {
    const [found] = (await conn.runAndReadAll(`SELECT count(*) = count(*) FILTER (line->>'type' = 'Feature' AND json_type(given) = 'OBJECT' AND ${once("line")} AND ${once("given")})
      AND ${words.map((word) => `count(${word}) > 0`).join(" AND ")} AS plain FROM ${lines}`)).getRowObjects();
    if (!found.plain) return null;
  } catch { return null; }
  return `(SELECT ${words.map((word, i) => `${word} AS ${ident(names[i])}`).join(", ")} FROM ${lines})`;
}

/** Every sign but the plainest by its number: the reader drops white space
 * around a name. */
const xml = (text: string) => text.replace(/[^\w./-]/gu, (sign) => `&#${sign.codePointAt(0)};`);

/** Which of the kinds that go by a GeoJSON's names the reader takes the file
 * for. An ArcGIS JSON has no column that is asked for here so far: its times
 * have no zone. */
async function kindOf(conn: DuckDBConnection, file: string): Promise<string> {
  for (const kind of DRIVERS.geojson.slice(0, -1)) {
    try { await columnsOf(conn, "geojson", reading(file, [kind])); return kind; } catch { /* another one */ }
  }
  return DRIVERS.geojson.at(-1)!;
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

async function headOf(file: string, bytes: number): Promise<string> {
  const handle = await open(file, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(bytes), 0, bytes, 0);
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
 * own rules. The XML declaration, which must come first, stays first. */
export async function prepareKml(file: string, copy: string): Promise<void> {
  const declaration = XML_DECLARATION.exec(await headOf(file, 1024))![0];
  await copyBehind(declaration + KML_START, file, declaration.length, copy);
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
  let depth = 0;
  for (let at = 0; at < head.length; at++) {
    const sign = head[at];
    if (sign === '"') {
      const from = at++;
      while (at < head.length && head[at] !== '"') at += head[at] === "\\" ? 2 : 1;
      if (depth !== 1 || head.slice(from, at + 1) !== '"features"') continue;
      const list = /^\s*:\s*\[\s*\]?/.exec(head.slice(at + 1, at + 1025));
      if (list) return list[0];
    } else if (sign === "{" || sign === "[") depth++;
    else if ((sign === "}" || sign === "]") && --depth === 0) return null;
  }
  return null;
}

/** The reader takes a GeoJSON for JSON-FG, a kind of its own, where a member
 * near its start has one of JSON-FG's names, as a property may. This copy is
 * taken for GeoJSON. Null for a file that has none of the names there, which
 * the reader refuses for what it is, and for one that begins with no object.
 * `placed` tells of shapes a GeoJSON has no place for, `empty` of a file
 * whose own list of features is empty. */
export async function prepareGeojson(file: string, copy: string): Promise<{ placed: boolean; empty: boolean } | null> {
  const head = await headOf(file, 1_000_000), before = ROOT.exec(head.slice(0, 1024))?.[0];
  if (!before || !hasFgMember(/^\s*"properties"\s*:\s*\{/.test(head.slice(before.length)) ? head : head.slice(0, 6000))) return null;
  const features = ownFeatures(head);
  let placed = false, last = "";
  await copyBehind(before + GEOJSON_START(features !== null), file, before.length, copy, (piece) => {
    last = last.slice(-256) + piece.toString("latin1");
    placed ||= PLACED.test(last);
  });
  return { placed, empty: !!features?.endsWith("]") };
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
  const [all] = await ask(`SELECT count(*) - count(text) AS ends, coalesce(sum(strlen(text)), 0) AS size FROM ${texts}`);
  if (Number(all.ends) !== 1 || Number(all.size) > DEFINITIONS) throw notClear("geopackage");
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
  const read = await conn.runAndReadAll(`SELECT * FROM ST_Read_Meta(${lit(file)})`);
  const [found] = read.getRowObjects() as Record<string, unknown>[];
  return found && DRIVERS[format].includes(String(found.driver_short_name)) ? found.layers : null;
}
