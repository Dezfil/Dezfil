import type { DuckDBConnection } from "@duckdb/node-api";
import { crsReferencesFile } from "@/lib/query/crs-policy.mjs";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import { shown } from "./engine-words";
import { crsFromType, namesNoSystem, namesWgs84, type FileColumn } from "./file-reader";
import { notClear, RefusedFile } from "./json-system";
import { lit } from "./sql";

/** A geometry column's coordinate system. `named` is false where the file says
 * nothing of it, and by its format means WGS 84 then. It is null where the file
 * says that nobody knows it. */
export interface ColumnSystem { crs: string | null; named: boolean | null }

/** The columns of a Parquet file as its GeoParquet part describes them. */
type Described = Record<string, { encoding?: unknown; crs?: unknown; bbox?: unknown } | undefined>;

/** The coordinate system of a Parquet file's geometry column. The engine puts
 * the one it knows into the column's type. Of any other it says nothing, and
 * the column looks as one that names none: so the file is asked itself. */
export async function parquetSystem(conn: DuckDBConnection, file: string, column: FileColumn): Promise<ColumnSystem> {
  const typed = crsFromType(column.type);
  // This one the engine also has for a column that is described without any.
  if (typed !== null && typed !== "OGC:CRS84") return { crs: typed, named: true };
  const own = await ownSystem(conn, file, column.name);
  if (own !== null) return typed !== null ? { crs: typed, named: true } : known(conn, column.name, await writtenOut(conn, file, own));
  const crs = (await describedColumns(conn, file))[column.name]?.crs;
  if (crs === undefined) return { crs: null, named: false };
  if (typed !== null) return { crs: typed, named: true };
  const { authority, code } = Object(Object(crs).id) as Record<string, unknown>;
  if (crs === null || !Object.keys(Object(crs)).length) return { crs: null, named: null };
  return known(conn, column.name, authority && code ? `${authority}:${code}` : JSON.stringify(crs));
}

/** What the column itself says, as the Parquet format has it since it knows
 * geometries: the text, or null for none. A column inside another one may have
 * the same name. */
async function ownSystem(conn: DuckDBConnection, file: string, name: string): Promise<string | null> {
  const rows = (await conn.runAndReadAll(`SELECT name, num_children, logical_type FROM parquet_schema(${lit(file)})`)).getRowObjects();
  // Each row stands before those inside of it, and the first holds them all.
  for (let at = 1; at < rows.length; at++) {
    if (rows[at].name === name) {
      const [, said] = /^Geo(?:metry|graphy)Type\(crs=(.*?)(?:, algorithm=[^,()]*)?\)$/s.exec(String(rows[at].logical_type)) ?? [];
      return said === undefined || said === "<null>" ? null : said;
    }
    for (let inside = Number(rows[at].num_children ?? 0); inside > 0; inside--) inside += Number(rows[++at]?.num_children ?? 0);
  }
  return null;
}

/** The two short ways the format has for a system: by a number, and by the name
 * of an entry of the file that holds the definition. */
async function writtenOut(conn: DuckDBConnection, file: string, said: string): Promise<string> {
  const [, way, what] = /^(srid|projjson):(.*)$/is.exec(said) ?? [];
  if (way?.toLowerCase() === "srid") return /^\d+$/.test(what) && Number(what) ? `EPSG:${what}` : what;
  return way ? await entryOf(conn, file, what) ?? said : said;
}

async function entryOf(conn: DuckDBConnection, file: string, key: string): Promise<string | null> {
  const [entry] = (await conn.runAndReadAll(`SELECT decode(value) AS value FROM parquet_kv_metadata(${lit(file)}) WHERE key = encode(${lit(key)})`)).getRowObjects();
  return entry ? String(entry.value) : null;
}

/** What the GeoParquet part of a file says of its columns, none where it has no
 * such part. */
export async function describedColumns(conn: DuckDBConnection, file: string): Promise<Described> {
  try {
    return Object(Object(JSON.parse(await entryOf(conn, file, "geo") ?? "{}")).columns) as Described;
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

/** The address of a page about a system with an EPSG number. The number is
 * taken from it, and the page is never asked. */
const PAGE = /^https?:\/\/(?:www\.)?(?:epsg\.io|spatialreference\.org\/ref\/epsg|opengis\.net\/gml\/srs\/epsg\.xml)[/#](\d{4,6})\/?$/i;

/** A system by what a file calls it, or the refusal of the file. */
async function known(conn: DuckDBConnection, column: string, said: string): Promise<ColumnSystem> {
  const [, number] = PAGE.exec(said.trim()) ?? [];
  if (number) return known(conn, column, `EPSG:${number}`);
  if (namesNoSystem(said)) return { crs: null, named: null };
  if (namesWgs84(said)) return { crs: "EPSG:4326", named: true };
  if (crsReferencesFile(said, true)) throw notClear("geoparquet");
  const unknown = new RefusedFile(`its column ${shown(column)} names a coordinate system Dezfil does not know: ${shown(said)}. Save it again in a system with an EPSG number, such as EPSG:25832`);
  // The projections take a name that is only like one of theirs, as "NA" is and
  // "84". So a name has to be one of the engine's own, as a whole.
  if (!/[:[{=]/.test(said) && !(await conn.runAndReadAll(`SELECT 1 FROM duckdb_coordinate_systems() WHERE lower(projjson->>'$.name') = lower(${lit(said.trim())}) LIMIT 1`)).currentRowCount) throw unknown;
  try {
    await conn.runAndReadAll(`SELECT ST_Transform(ST_Point(0, 0), ${lit(said)}, 'EPSG:4326', always_xy := true)`);
  } catch {
    currentTrustedOperation()?.assertCanCommit();
    throw unknown;
  }
  return { crs: said, named: true };
}
