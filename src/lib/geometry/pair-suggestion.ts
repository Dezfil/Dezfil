import type { DuckDBConnection } from "@duckdb/node-api";
import type { AccountScope } from "@/lib/auth/scope";
import { ident, lit } from "@/lib/ingest/sql";
import type { DataTable } from "@/lib/metadata/tables";
import { reachableTableBoxes } from "@/lib/table-extents";
import { IN_METRES } from "./projections";
import { mostlyNotDegrees, suggestProjection, tellingPairs, type Pair, type Place } from "./suggest-projection";
import type { GeometryChoice, ProjectionSuggestion } from "./types";

/** The projection to suggest for a choice, or null when none is missing: only
 * for a pair without one, and only when most of its sampled rows are not
 * degrees. The boxes are those of the tables the caller can open, so the
 * answer never depends on a table they cannot. */
export async function pairSuggestion(scope: AccountScope, conn: DuckDBConnection, from: string, table: Pick<DataTable, "id">, choice: GeometryChoice, sampleRows: number): Promise<ProjectionSuggestion | null> {
  if (choice.format !== "pair" || choice.epsg !== undefined) return null;
  const [x, y] = choice.columns.map(column => `TRY_CAST(${ident(column)} AS DOUBLE)`);
  const rows = (await conn.runAndReadAll(`SELECT ${x}, ${y} FROM (SELECT * FROM ${from} LIMIT ${sampleRows})`)).getRows();
  const pairs = tellingPairs(rows as [unknown, unknown][]);
  if (!mostlyNotDegrees(pairs)) return null;
  const boxes = (await reachableTableBoxes(scope)).filter(other => other.table.id !== table.id).map(({ box }) => box);
  return suggestProjection(pairs, boxes.length ? await readings(conn, pairs) : [], boxes);
}

/** Where each listed projection puts these rows. */
async function readings(conn: DuckDBConnection, pairs: readonly Pair[]): Promise<{ epsg: number; places: Place[] }[]> {
  const values = pairs.map(([x, y], i) => `(${i}, ${x}::DOUBLE, ${y}::DOUBLE)`).join(", ");
  const placed = IN_METRES.map(epsg => `TRY(ST_Transform(ST_Point(x, y), ${lit(`EPSG:${epsg}`)}, 'EPSG:4326', always_xy := true)) AS p${epsg}`);
  const columns = IN_METRES.flatMap(epsg => [`ST_X(p${epsg})`, `ST_Y(p${epsg})`]);
  const rows = (await conn.runAndReadAll(`SELECT ${columns.join(", ")} FROM (SELECT i, ${placed.join(", ")} FROM (VALUES ${values}) AS t(i, x, y)) ORDER BY i`)).getRows() as (number | null)[][];
  return IN_METRES.map((epsg, at) => ({
    epsg,
    places: rows.map((row): Place => {
      const lon = row[at * 2], lat = row[at * 2 + 1];
      return lon === null || lat === null ? null : [lon, lat];
    }),
  }));
}
