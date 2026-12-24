import type { DuckDBConnection } from "@duckdb/node-api";
import { createReadStream, createWriteStream } from "node:fs";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import { lit } from "./sql";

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

/** The file as a relation. Of a file with layers, one that `fileLayers`
 * named: the reader ends the process on a layer that is not there. */
export function fileRelation(format: ReaderFormat, file: string, layer: string | null = null): string {
  return `ST_Read(${[lit(file), ...(layer === null ? [] : [`layer := ${lit(layer)}`]),
    `allowed_drivers := [${DRIVERS[format].map(lit).join(", ")}]`].join(", ")})`;
}

/** The start of a KML as `prepareKml` writes it: a mark the reader knows KML
 * by, and room for all it looks at to tell the kind. */
const KML_START = `<!--<kml-->${" ".repeat(16 * 1024)}`;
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

/** The start of an object as `prepareGeojson` writes it: a type the reader
 * knows GeoJSON by and then none, so that only the file's own type counts,
 * and room for all the reader looks at to tell the kind. With an empty list
 * of features the reader takes the file's own list feature by feature, and
 * does not hold the whole file at once. */
const GEOJSON_START = (list: boolean) => `"type":"Feature","type":null,${list ? '"features":[],' : ""}${" ".repeat(16 * 1024)}`;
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
  const head = await headOf(file, 1_000_000), before = /^(?:\xef\xbb\xbf)?[\s\x1e]*\{/.exec(head.slice(0, 1024))?.[0];
  if (!before || !hasFgMember(/^\s*"properties"\s*:\s*\{/.test(head.slice(before.length)) ? head : head.slice(0, 6000))) return null;
  const features = ownFeatures(head);
  let placed = false, last = "";
  await copyBehind(before + GEOJSON_START(features !== null), file, before.length, copy, (piece) => {
    last = last.slice(-256) + piece.toString("latin1");
    placed ||= PLACED.test(last);
  });
  return { placed, empty: !!features?.endsWith("]") };
}

/** What the reader says a file holds, or null where it is not of its kind.
 * Its metadata function takes no list of kinds: the first bytes stand in for
 * one, and the kind it names is compared as well. */
export async function fileLayers(conn: DuckDBConnection, format: Exclude<ReaderFormat, "geojson">, file: string): Promise<unknown | null> {
  if (!STARTS[format](await headOf(file, KML_START.length + 1024))) return null;
  const read = await conn.runAndReadAll(`SELECT * FROM ST_Read_Meta(${lit(file)})`);
  const [found] = read.getRowObjects() as Record<string, unknown>[];
  return found && DRIVERS[format].includes(String(found.driver_short_name)) ? found.layers : null;
}
