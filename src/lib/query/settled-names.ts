import type { DuckDBConnection } from "@duckdb/node-api";
import { NAMED_TABLE_FUNCTIONS } from "./file-policy";
import { settledText } from "./settled-sql";
import { parseSqlJson } from "./sql-json";
import { constantArgument, isSqlNode, parseSql, selectNode, sqlText, type SqlNode } from "./sql-tree";

/**
 * Whether a statement names the same datasets each time it runs.
 *
 * A table function may take the name of a table, or SQL to run, as a text it
 * computes. Reading such a statement once says which datasets it names only
 * when that text cannot come out differently later: it is written out, or
 * computed from functions that answer the same every time. What cannot be
 * told is no; a text that is no statement names nothing.
 */
const RUNS_SQL = new Set(["query", "json_execute_serialized_sql"]);
/** SQL that carries SQL; nobody writes it near this deep. */
const DEPTH = 8;

export async function settledNames(conn: DuckDBConnection, sql: string): Promise<boolean> {
  const tree = await parseSql(conn, sql);
  if (tree.error !== false) return true;
  try { return await inTree(conn, tree, 0); } catch { return false; }
}

async function inTree(conn: DuckDBConnection, tree: SqlNode, depth: number): Promise<boolean> {
  if (tree.error !== false || depth > DEPTH) return false;
  const visit = async (value: unknown): Promise<boolean> => {
    if (Array.isArray(value)) {
      for (const child of value) if (!await visit(child)) return false;
      return true;
    }
    if (!isSqlNode(value)) return true;
    if (value.type === "TABLE_FUNCTION" && isSqlNode(value.function) && !await inCall(conn, value.function, depth)) return false;
    return visit(Object.values(value));
  };
  return visit(tree.statements);
}

async function inCall(conn: DuckDBConnection, call: SqlNode, depth: number): Promise<boolean> {
  const name = String(call.function_name).toLowerCase();
  const argument = Array.isArray(call.children) ? call.children[0] : undefined;
  if (argument === undefined || (!RUNS_SQL.has(name) && !NAMED_TABLE_FUNCTIONS.has(name))) return true;
  if (!isSqlNode(argument) || argument.class !== "CONSTANT") {
    const alone = await parseSql(conn, "SELECT 1");
    (selectNode(alone).select_list as unknown[])[0] = argument;
    if (!await settledText(conn, await sqlText(conn, alone))) return false;
  }
  if (!RUNS_SQL.has(name)) return true;
  const carried = await constantArgument(conn, argument);
  if (typeof carried !== "string") return false;
  return inTree(conn, name === "query" ? await parseSql(conn, carried) : parseSqlJson(carried), depth + 1);
}
