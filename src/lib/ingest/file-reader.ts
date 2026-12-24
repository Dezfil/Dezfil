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
 * and room for all the reader looks at to tell the kind. */
const GEOJSON_START = `"type":"Feature","type":null,${" ".repeat(16 * 1024)}`;
/** A shape of JSON-FG's, which stands beside the geometry. */
const PLACED = /"place"\s*:\s*\{\s*(?:"type"\s*:\s*"(?:Multi)?(?:Point|LineString|Polygon|Polyhedron|Prism|Curve|Surface|GeometryCollection|CircularString|CompoundCurve|CurvePolygon)"|"coordinates")/;

/** The reader takes a GeoJSON for JSON-FG, a kind of its own, where a member
 * near its start is named `featureType`, `coordRefSys`, `time` or `place`, as
 * a property may be. This copy is taken for GeoJSON. Null where the file
 * begins with no object. `placed` tells of shapes a GeoJSON has no place for. */
export async function prepareGeojson(file: string, copy: string): Promise<{ placed: boolean } | null> {
  const before = /^(?:\xef\xbb\xbf)?[\s\x1e]*\{/.exec(await headOf(file, 1024))?.[0];
  if (!before) return null;
  let placed = false, last = "";
  await copyBehind(before + GEOJSON_START, file, before.length, copy, (piece) => {
    last = last.slice(-256) + piece.toString("latin1");
    placed ||= PLACED.test(last);
  });
  return { placed };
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
