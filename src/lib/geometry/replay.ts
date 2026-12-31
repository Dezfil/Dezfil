import type { DuckDBConnection } from "@duckdb/node-api";
import type { DataTable, TableFormat } from "@/lib/metadata/tables";
import { ApiError } from "@/lib/api/errors";
import { isCanonicalEquivalent } from "@/lib/crs";
import { suspectCsvHeader } from "@/lib/ingest/csv-geometry";
import { readCsv } from "@/lib/ingest/csv-reading";
import { recordAfter, type HeldColumns } from "@/lib/ingest/csv-record";
import { crsFromType, fileRelation, jsonSystem } from "@/lib/ingest/file-reader";
import { requireNamedSystems } from "@/lib/ingest/json-system";
import { noneOnEarth } from "@/lib/ingest/left-out";
import { parquetSystem } from "@/lib/ingest/parquet-system";
import { ident, lit } from "@/lib/ingest/sql";
import { buildGeometryArtifact } from "./build";
import { geometryColumns } from "./read";
import { parseGeometryChoice } from "./choice";
import type { GeometryState } from "./state";

export interface GeometryReplay { table: DataTable; state: GeometryState }
function conflictingSource(message: string): never {
  throw new ApiError("geometry_choice_invalid", message, 422, { issues: [{ code: "conflicting_crs", message }] });
}
/** Re-read original values before any ordinary converter consumes/reprojects
 * them. The current output is never a refresh input. */
export async function replayGeometryRelation(conn: DuckDBConnection, from: string, artifact: string, replay: GeometryReplay, systemOf = async ({ type }: { name: string; type: string }) => crsFromType(type)) {
  const { table, state } = replay;
  const choice = parseGeometryChoice(state.replayChoice ?? state.choice);
  let relation = from;
  const columns = await geometryColumns(conn, relation);
  let geometryColumn: string | null = null;
  if (state.nativeSource) {
    const selected = columns.find(c => c.name === choice.columns[0]);
    if (!selected) throw new ApiError("column_unavailable", `Column "${choice.columns[0]}" is no longer available.`, 400);
    geometryColumn = selected.name;
    const declared = await systemOf(selected);
    if (declared) {
      const code = /^[\w:. -]+$/.test(declared) && isCanonicalEquivalent(`GEOMETRY('${declared}')`) ? 4326 : Number(declared.match(/^EPSG:([0-9]+)$/i)?.[1]);
      if (!code || code !== choice.epsg) conflictingSource(`The fresh source declares ${declared}. The saved projection cannot override it.`);
    }
    if (selected.type === "BLOB") {
      relation = `(SELECT * REPLACE (TRY(ST_GeomFromWKB(${ident(selected.name)})) AS ${ident(selected.name)}) FROM ${from})`;
    }
  }
  // A retained-source replay starts from a plain source relation. A native
  // replay starts from its original geometry and is licensed only by the
  // saved native-source flag and the declaration check above.
  const source: DataTable = {
    ...table, geometryColumn, geometryRecord: undefined, geometryCandidates: undefined,
    crsAssumed: !!state.nativeSource,
    headerSuspect: table.format === "csv" && suspectCsvHeader(columns),
  };
  const built = await buildGeometryArtifact(conn, relation, artifact, source, null, choice, state.outputColumn ?? undefined);
  return built;
}
/** The system a file declares for a column, or none. One that names no system
 * means WGS 84 by its format, unless its numbers are none of longitude and
 * latitude: the first import took it so too. */
export async function declaredSystem(conn: DuckDBConnection, from: string, column: string, { crs, named }: { crs: string | null; named: boolean | null }): Promise<string | null> {
  if (named !== false || crs === "") return crs;
  return await noneOnEarth(conn, from, column) ? null : "EPSG:4326";
}
export async function replayFileGeometry(conn: DuckDBConnection, format: TableFormat, sourcePath: string, artifact: string, replay: GeometryReplay, held?: HeldColumns) {
  if (format === "geojson") {
    const { from, columns, named } = await fileRelation(conn, format, sourcePath);
    return replayGeometryRelation(conn, from, artifact, replay, async ({ name, type }) => declaredSystem(conn, from, name, await jsonSystem(conn, sourcePath, crsFromType(type), named, columns)));
  }
  if (format === "csv") {
    const reading = await readCsv(conn, sourcePath, held);
    return { ...await replayGeometryRelation(conn, reading.from, artifact, replay), csvColumns: recordAfter(reading, held) };
  }
  const from = `read_parquet(${lit(sourcePath)})`;
  if (format !== "geoparquet") return replayGeometryRelation(conn, from, artifact, replay);
  requireNamedSystems(format, await geometryColumns(conn, from));
  return replayGeometryRelation(conn, from, artifact, replay, async (column) => column.type.startsWith("GEOMETRY") ? declaredSystem(conn, from, column.name, await parquetSystem(conn, sourcePath, column)) : null);
}
