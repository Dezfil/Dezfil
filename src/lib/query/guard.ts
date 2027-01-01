import { projectionRejection } from "./projection-policy";
import type { DuckDBConnection } from "@duckdb/node-api";
import { ApiError, QUERY_AT_FAULT, sqlRejected } from "@/lib/api/errors";
import { parseSql, sqlText } from "./sql-tree";
import { enforceFilePolicy, READ_ONLY_REJECTION } from "./file-policy";
import { offsetPosition, safeEngineMessage } from "./engine-message";

/**
 * First hardening layer: only read-only SELECT statements pass (spec:
 * Query). Classification uses DuckDB's own parser via json_serialize_sql —
 * which serializes SELECT statements only — rather than a fragile keyword
 * blocklist. The hardened session (duckdb.ts) is the second layer.
 */

interface SerializedSql {
  error: boolean;
  error_type?: string;
  error_message?: string;
  /** The parser's 0-based offset into the statement, as a string. */
  position?: unknown;
  statements?: unknown[];
}

export async function assertReadOnlySelect(
  conn: DuckDBConnection,
  sql: string,
): Promise<void> {
  await readOnlySql(conn, sql);
}

/** The admitted SQL freezes dynamic targets without changing stored SQL. */
export async function readOnlySql(conn: DuckDBConnection, sql: string): Promise<string> {
  // The engine may read past this character in one place and stop there in
  // another, and would then run less than what is checked here.
  if (sql.includes("\0")) throw new ApiError("sql_error", "The query holds a character that SQL does not know: U+0000.", 400, QUERY_AT_FAULT);
  const tree = await parseSql(conn, sql);
  const parsed = tree as unknown as SerializedSql;

  if (parsed.error) {
    // The parser accepted the syntax but it is not a SELECT statement.
    if (parsed.error_type === "not implemented") {
      throw sqlRejected(READ_ONLY_REJECTION);
    }
    // Genuine parse problem — surface the engine's own message, and where
    // the parser stopped, in the user's coordinates.
    const position = offsetPosition(sql, parsed.position);
    throw new ApiError(
      "sql_error",
      safeEngineMessage(parsed.error_message ?? "The query could not be parsed."),
      400,
      // Only the parser's own word is about the text.
      { ...(position ? { position } : {}), ...(parsed.error_type === "parser" || parsed.error_type === "syntax" ? QUERY_AT_FAULT : {}) },
    );
  }

  const statements = parsed.statements?.length ?? 0;
  if (statements !== 1) {
    throw sqlRejected(statements ? "Send exactly one statement per query."
      : "There is no query here yet, only a comment or nothing. Write one that starts with SELECT.");
  }
  try {
    const changed = await enforceFilePolicy(conn, tree, nested => readOnlySql(conn, nested));
    return changed ? await sqlText(conn, tree) : sql;
  } catch (error) {
    throw projectionRejection(error) ?? error;
  }
}
