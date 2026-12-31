import type { TableFormat } from "@/lib/metadata/tables";
import type { GeometryCandidate, GeometryRecord } from "@/lib/geometry-evidence";
import { GRIDS } from "@/lib/query/crs-grids.mjs";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import type { CsvRecord } from "@/lib/csv-columns";
import type { HeldColumns } from "./csv-record";
import { planCsvSource } from "./csv-source";
import { shown } from "./engine-words";
import { crsFromType, fileRelation, jsonSystem, ownMember, type FileColumn } from "./file-reader";
import { RefusedFile, requireNamedSystems } from "./json-system";
import { lackingOfParquet } from "./left-out";
import { parquetSystem } from "./parquet-system";
import { ident, lit } from "./sql";

export interface SourcePlan {
  geometryRecord?: GeometryRecord | null;
  geometryCandidates?: GeometryCandidate[];
  select: string;
  /** The geometry column, where the plan knows it already. */
  geometryColumn?: string | null;
  /** The geometry on the map and its system, where the plan turns it to WGS 84. */
  turned?: { geometry: string; crs: string };
  crsAssumed: boolean;
  /** The file names no coordinate system, and its format means WGS 84 then. */
  unnamed?: boolean;
  /** What the dataset will lack of the file, in words for a person. */
  missing?: string[];
  /** The file is a TopoJSON, of which the reader takes a part. */
  topology?: boolean;
  /** The suspect-header signals — only the CSV road can
   * raise it; advisory, independent of recognition. */
  headerSuspect: boolean;
  /** How the columns of a CSV were read, for the next time. */
  csvColumns?: CsvRecord;
}

export async function geometryColumnOfSelect(
  conn: import("@duckdb/node-api").DuckDBConnection,
  select: string,
): Promise<string | null> {
  const described = await conn.runAndReadAll(`DESCRIBE ${select}`);
  const columns = described.getRowObjects() as unknown as {
    column_name: string;
    column_type: string;
  }[];
  return (
    columns.find((column) =>
      String(column.column_type).startsWith("GEOMETRY"),
    )?.column_name ?? null
  );
}

/** Whether a geometry in this system is turned. */
export function isTurned(crs: string | null): crs is string {
  return !!crs && !isWgs84(crs);
}
function isWgs84(crs: string): boolean {
  const c = crs.toUpperCase();
  return c === "OGC:CRS84" || c === "EPSG:4326";
}

/** A file's rows, with the geometry turned to WGS 84 where the file has it in
 * another system. */
export function inWgs84(from: string, geometry: string, crs: string | null): string {
  if (!isTurned(crs)) return `SELECT * FROM ${from}`;
  return `SELECT * EXCLUDE (${ident(geometry)}), ${turning(geometry, crs)} FROM ${from}`;
}
const turning = (geometry: string, crs: string) => `ST_Transform(${ident(geometry)}, ${lit(crs)}, 'EPSG:4326', always_xy := true) AS ${ident(geometry)}`;

/** The grid that a system cannot do without, by its proper name. One that it
 * can do without has an "@" before it. */
function gridOf(crs: string): string | null {
  return [...crs.matchAll(/"value":\s*"([\w.+@,-]+)"/g)].flatMap(([, names]) => names.split(",")).find((name) => GRIDS.has(name)) ?? null;
}

/** What a file is told that is turned without a grid its system asks for where
 * there is one. */
export function withoutShift(crs: string | null): string[] {
  const grid = [...(crs ?? "").matchAll(/@([\w.+-]+)/g)].map(([, name]) => name).find((name) => GRIDS.has(name));
  return grid === undefined ? [] : [`its coordinate system names the shift grid "${grid}", which Dezfil does not have: places can be some 150 m off`];
}

/** Whether a geometry came out of a turn without a finite number. */
function withoutPlace(geometry: string): string {
  const [west, east, south, north] = ["ST_XMin", "ST_XMax", "ST_YMin", "ST_YMax"].map((edge) => `${edge}(${ident(geometry)})`);
  return `NOT (isfinite(${west}) AND isfinite(${east}) AND isfinite(${south}) AND isfinite(${north}) AND ${west} <= ${east} AND ${south} <= ${north})`;
}

/** The geometry columns of a Parquet file that are not on the map. Each is
 * turned by its own system. One that cannot be is left as the file has it, and
 * that is said: the map does not need it. */
async function furtherColumns(conn: import("@duckdb/node-api").DuckDBConnection, file: string, from: string, columns: FileColumn[]): Promise<{ turned: { geometry: string; crs: string }[]; missing: string[] }> {
  const turned: { geometry: string; crs: string }[] = [], missing: string[] = [];
  for (const column of columns) {
    try {
      const { crs } = await parquetSystem(conn, file, column);
      if (!isTurned(crs)) continue;
      const [{ lost }] = (await conn.runAndReadAll(`SELECT count(*) FILTER (WHERE ${withoutPlace(column.name)}) AS lost FROM (SELECT ${turning(column.name, crs)} FROM ${from})`)).getRowObjects();
      if (Number(lost)) throw new RefusedFile();
      turned.push({ geometry: column.name, crs });
    } catch {
      currentTrustedOperation()?.assertCanCommit();
      missing.push(`the geometry in its column ${shown(column.name)}, which is not the one on the map, could not be turned to WGS 84 and keeps the numbers it has in the file`);
    }
  }
  return { turned, missing };
}

/** Refuses a file with a geometry that could not be turned to WGS 84: a place
 * outside of what its coordinate system covers comes out of the turn without a
 * finite number, and so does every place of a system that needs a grid. PROJ
 * has the grids' names here, and none of their files. A row goes by its own
 * `number` where it has one, or else by its place. */
export async function requireTurned(conn: import("@duckdb/node-api").DuckDBConnection, artifact: string, { geometry, crs }: { geometry: string; crs: string }, layer?: string, number?: string): Promise<void> {
  // A column without one value is none of geometries once it is written.
  const [kept] = (await conn.runAndReadAll(`DESCRIBE SELECT ${ident(geometry)} FROM read_parquet(${lit(artifact)})`)).getRowObjects();
  if (!String(kept.column_type).startsWith("GEOMETRY")) return;
  const [row] = (await conn.runAndReadAll(`SELECT count(*) AS n, ${number === undefined ? "min(file_row_number) + 1" : `min_by(${ident(number)}, file_row_number)`} AS first FROM read_parquet(${lit(artifact)}, file_row_number := true)
    WHERE ${withoutPlace(geometry)}`)).getRowObjects();
  const lost = Number(row.n), said = (n: unknown) => Number(n).toLocaleString("en-US");
  if (!lost) return;
  const grid = gridOf(crs);
  throw new RefusedFile(grid ? `its coordinate system needs the grid "${grid}", and Dezfil has no file of it: save the data in WGS 84 first` : `${said(lost)} ${lost === 1 ? "geometry" : "geometries"}${layer === undefined ? "" : ` of "${layer}"`} cannot be turned to WGS 84, the first in row ${said(row.first)}: correct or remove what is wrong there, or check the coordinate system the file names`);
}

/** Blob columns by these names are probed as WKB geometry. */
const WKB_BLOB_NAMES = ["geometry", "geom", "wkb_geometry"];

export async function planSource(
  conn: import("@duckdb/node-api").DuckDBConnection,
  format: TableFormat,
  sourcePath: string,
  held?: HeldColumns,
): Promise<SourcePlan> {
  switch (format) {
    case "geoparquet": {
      const from = `read_parquet(${lit(sourcePath)})`;
      const described = await conn.runAndReadAll(
        `DESCRIBE SELECT * FROM ${from}`,
      );
      const columns = (
        described.getRowObjects() as unknown as {
          column_name: string;
          column_type: string;
        }[]
      ).map((c) => ({ name: c.column_name, type: c.column_type }));
      requireNamedSystems("geoparquet", columns);

      const [first, ...others] = columns.filter(({ type }) => type.startsWith("GEOMETRY"));
      if (first) {
        // The first one is the one on the map.
        const { crs, named } = await parquetSystem(conn, sourcePath, first), further = await furtherColumns(conn, sourcePath, from, others);
        const turned = [...(isTurned(crs) ? [{ geometry: first.name, crs }] : []), ...further.turned];
        return {
          // Several keep their places.
          select: others.length ? `SELECT *${turned.length ? ` REPLACE (${turned.map(({ geometry, crs }) => turning(geometry, crs)).join(", ")})` : ""} FROM ${from}` : inWgs84(from, first.name, crs),
          turned: isTurned(crs) ? { geometry: first.name, crs } : undefined,
          missing: [...withoutShift(crs), ...further.missing],
          crsAssumed: named === null,
          unnamed: named === false,
          headerSuspect: false,
        };
      }

      // No GeoParquet metadata: probe documented blob column names as WKB,
      // under the stated WGS84 assumption (spec: no declared CRS).
      const blob = columns.find(
        (c) =>
          c.type === "BLOB" && WKB_BLOB_NAMES.includes(c.name.toLowerCase()),
      );
      if (blob) {
        try {
          await conn.runAndReadAll(
            `SELECT ST_GeomFromWKB(${ident(blob.name)}) FROM ${from} LIMIT 100`,
          );
          return {
            select: `SELECT * EXCLUDE (${ident(blob.name)}), ST_GeomFromWKB(${ident(blob.name)}) AS ${ident(blob.name)} FROM ${from}`,
            crsAssumed: true,
            headerSuspect: false,
          };
        } catch {
          // Not WKB after all — import as a plain column.
        }
      }
      return {
        select: `SELECT * FROM ${from}`,
        crsAssumed: false,
        missing: await lackingOfParquet(conn, sourcePath),
        headerSuspect: false,
      };
    }
    case "geojson": {
      const { from, columns, named, missing } = await fileRelation(conn, "geojson", sourcePath);
      const geom = columns.find((c) => c.type.startsWith("GEOMETRY"));
      // A GeoJSON is in WGS84 by its specification, declared and not assumed,
      // and an older one may name another system, as an ArcGIS JSON does.
      const system = geom ? await jsonSystem(conn, sourcePath, crsFromType(geom.type), named, columns) : null, crs = system?.crs ?? null;
      return {
        select: geom ? inWgs84(from, geom.name, crs) : `SELECT * FROM ${from}`,
        geometryColumn: geom?.name ?? null,
        turned: isTurned(crs) ? { geometry: geom!.name, crs } : undefined,
        missing: [...withoutShift(crs), ...missing],
        crsAssumed: crs === "",
        unnamed: system?.named === false,
        topology: await ownMember(sourcePath, "type") === '"Topology"',
        headerSuspect: false,
      };
    }
    case "shapefile":
    case "geopackage":
    case "kml":
      // Container formats fan out per layer and take the spatial ingest
      // road (gdal-formats.ts); reaching this switch with one is a bug.
      throw new Error(`format "${format}" takes the spatial ingest road`);
    case "csv":
      return planCsvSource(conn, sourcePath, held);
  }
}

