import path from "node:path";
import type { DuckDBConnection } from "@duckdb/node-api";
import { ApiError } from "@/lib/api/errors";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import type { DataTable } from "@/lib/metadata/tables";
import { isScalarNumeric } from "@/lib/operations/column-types";
import { isTrustedOperationRefusal } from "@/lib/trusted-operation";
import type { ArtifactMeta } from "./ingest";
import { lit } from "./sql";

interface Named { name: string; kind: string }

/** A name without what people change in one that stays the same: capitals,
 * blanks, signs, and the two ways to write an accent. */
const plain = (name: string) => name.normalize("NFC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "") || name;

/** Names that the readers give: a feature's number, and the columns of a CSV
 * without a header. They say nothing of a file. */
const GIVEN = /^(?:ogc_fid|column\d+)$/i;
const kindOf = (type: string) => (isScalarNumeric(type) ? "numeric" : /^(?:DATE|TIMESTAMP)/.test(type) ? "time" : type);

/** Whether a file has shapes, and its columns but for those, which Dezfil may
 * have made out of others, under a name of its own. */
async function inFile(conn: DuckDBConnection, artifact: string, geometryColumn: string | null): Promise<{ shapes: boolean; columns: Named[] }> {
  const all = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM read_parquet(${lit(artifact)})`)).getRowObjects()
    .map((column) => ({ name: String(column.column_name), kind: kindOf(String(column.column_type)) }));
  const columns = all.filter(({ name }) => name !== geometryColumn);
  return { shapes: columns.length < all.length, columns: columns.filter(({ name }) => !/^ogc_fid$/i.test(name)) };
}

/** As many rows as a list has and a message has not. */
const MANY = 10;

/**
 * A refresh replaces the rows of a table for good, so the file has to be that
 * table still. One with none of its columns is another file: a message in
 * place of the data, or something else under the same link.
 *
 * Names alone do not always tell. Every column of a file can be renamed, and
 * a file without a header names none, or takes its first row for the names.
 * Then what it holds has to tell: at least half as many rows as the table,
 * shapes where the table has shapes, and the same kinds of columns.
 *
 * A GeoJSON without features names no columns, and has none to lose.
 */
export async function requireSameTable(table: DataTable, artifact: string, { geometryColumn, rowCount }: Pick<ArtifactMeta, "geometryColumn" | "rowCount">): Promise<void> {
  if (!["csv", "geoparquet", "geojson"].includes(table.format) || (table.format === "geojson" && !rowCount)) return;
  const same = await withConnection(async (conn) => {
    const held = await inFile(conn, path.join(dataDir(), table.file), table.geometryColumn).catch((error: unknown) => {
      if (isTrustedOperationRefusal(error)) throw error;
      // Rows that cannot be read any more are not worth keeping.
      return null;
    });
    if (held === null) return true;
    const now = await inFile(conn, artifact, geometryColumn);
    if (!held.columns.length) return now.shapes || !held.shapes;
    const names = new Set(now.columns.map(({ name }) => plain(name)));
    if (held.columns.some(({ name }) => !GIVEN.test(name) && names.has(plain(name)))) return true;
    if (!rowCount || rowCount < table.rowCount / 2 || (held.shapes && !now.shapes)) return false;
    const many = rowCount >= MANY, asMany = held.columns.length === now.columns.length;
    const alike = held.columns.filter(({ kind }, i) => kind === now.columns[i]?.kind).length, kept = alike === held.columns.length;
    if (table.headerSuspect) return kept || (many && (asMany || now.columns.length > 1));
    if (held.columns.every(({ name }) => GIVEN.test(name))) {
      // It still has no header, and a column more may stand between the others.
      const stillNone = now.columns.length >= held.columns.length && now.columns.every(({ name }) => GIVEN.test(name));
      return kept || (many && asMany) || (stillNone && alike > held.columns.length / 2);
    }
    return many && asMany && kept && held.columns.length > 1;
  });
  if (!same) {
    throw new ApiError("malformed_file", "The file has none of this table's columns, so it seems to be another file. To use it, import it as a new table.", 422);
  }
}
