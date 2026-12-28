import type { DuckDBConnection } from "@duckdb/node-api";
import { ApiError } from "@/lib/api/errors";
import { parseSqlJson } from "./sql-json";
import { sameStatement } from "./same-statement";
import { wrappable } from "./compile";
export type SqlNode = Record<string, unknown>;
export const isSqlNode = (value: unknown): value is SqlNode => typeof value === "object" && value !== null && !Array.isArray(value);
export async function parseSql(conn: DuckDBConnection, sql: string): Promise<SqlNode> {
  const rows = await conn.runAndReadAll("SELECT json_serialize_sql(?::VARCHAR) AS j", [sql]);
  return parseSqlJson(String(rows.getRowObjects()[0].j));
}
/** Puts otherwise what the engine reads and does not write down the same. A
 * cross join becomes a comma, which binds less than the joins around it do: it
 * is made one on a condition that holds. A DOUBLE becomes a DECIMAL: it is made
 * a cast. */
async function sayWritably(conn: DuckDBConnection, value: unknown, parsed = new Map<string, string>()): Promise<void> {
  if (Array.isArray(value)) { for (const child of value) await sayWritably(conn, child, parsed); return; }
  if (!isSqlNode(value)) return;
  const expression = async (sql: string): Promise<SqlNode> => {
    if (!parsed.has(sql)) parsed.set(sql, JSON.stringify((selectNode(await parseSql(conn, `SELECT ${sql}`)).select_list as unknown[])[0]));
    return parseSqlJson(parsed.get(sql)!);
  };
  if (value.type === "JOIN") for (const side of [value.left, value.right]) {
    if (!isSqlNode(side) || side.type !== "JOIN" || side.ref_type !== "CROSS") continue;
    side.ref_type = "REGULAR";
    side.condition = await expression("true");
  }
  const constant = value.class === "CONSTANT" && isSqlNode(value.value) ? value.value : null;
  if (constant && isSqlNode(constant.type) && constant.type.id === "DOUBLE" && constant.is_null === false) {
    const { alias, query_location } = value, cast = await expression("CAST('0' AS DOUBLE)");
    ((cast.child as SqlNode).value as SqlNode).value = JSON.stringify(constant.value);
    delete value.value;
    Object.assign(value, cast, { alias, query_location });
    return;
  }
  for (const child of Object.values(value)) await sayWritably(conn, child, parsed);
}
/** A tree as SQL to run. The engine writes some names out without their quotes,
 * and what stands in such a name would then run, though nothing has checked it.
 * So the text is read again, and is refused unless it says what the tree does. */
export async function sqlText(conn: DuckDBConnection, tree: SqlNode): Promise<string> {
  await sayWritably(conn, tree);
  const rows = await conn.runAndReadAll("SELECT s, json_serialize_sql(s) AS j FROM (SELECT json_deserialize_sql(?::JSON) AS s)", [JSON.stringify(tree)]);
  const { s, j } = rows.getRowObjects()[0];
  if (!sameStatement(tree, parseSqlJson(String(j)))) throw misread();
  return String(s);
}
const misread = (what = "Use letters, digits and underscores in the names you give.") => new ApiError("sql_rejected", `The engine would read this query differently from how it is written. ${what}`, 400);
const UNCLEAR_END = "Leave out the comment at its end, and what stands between dollar signs or after a backslash.";
/** A checked statement without the comment or semicolon at its end, so that it
 * can stand in brackets inside another. The engine reads it there as well: it
 * has to end where its bracket does and say the same as alone, or what follows
 * could become a part of it, and a part of it something else. */
export async function closedSql(conn: DuckDBConnection, sql: string): Promise<string> {
  sql = sql.trimEnd();
  const body = wrappable(sql);
  const rows = await conn.runAndReadAll("SELECT json_serialize_sql(?::VARCHAR) AS alone, json_serialize_sql(?::VARCHAR) AS inside, json_serialize_sql('SELECT * FROM (SELECT 1) AS q') AS around", [sql, `SELECT * FROM (${body}) AS q`]);
  const [alone, inside, around] = ["alone", "inside", "around"].map((name) => parseSqlJson(String(rows.getRowObjects()[0][name])));
  if (alone.error !== false || (alone.statements as unknown[]).length !== 1) throw misread(UNCLEAR_END);
  (selectNode(around).from_table as SqlNode).subquery = (alone.statements as unknown[])[0];
  if (wrappable(body) !== body || !sameStatement(around, inside)) throw misread(UNCLEAR_END);
  return body;
}
/** A tree as SQL that is only read again, and never runs as it is. */
export async function sqlTextToRead(conn: DuckDBConnection, tree: string): Promise<string> {
  const rows = await conn.runAndReadAll("SELECT json_deserialize_sql(?::JSON) AS s", [tree]);
  return String(rows.getRowObjects()[0].s);
}
/** A name as the engine compares it, which folds the letters A to Z and no
 * others: `toLowerCase` would take two names for one that the engine tells
 * apart, as it folds the sign for Kelvin to a `k`. */
export const foldName = (name: string): string => name.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
/** The names of WITH clauses that one part of a node may use. A recursive
 * definition has its own name in its second part alone. In the first one the
 * engine looks for a table of that name, and then for a file. */
export function namesWithin(node: SqlNode, key: string, names: ReadonlySet<string>): ReadonlySet<string> {
  return node.type === "RECURSIVE_CTE_NODE" && key === "right" ? new Set([...names, foldName(String(node.cte_name))]) : names;
}
export function selectNode(tree: SqlNode): SqlNode { return ((tree.statements as SqlNode[])[0].node as SqlNode); }
/** A table-function binder folds constants but refuses subqueries and columns. */
export async function constantArgument(conn: DuckDBConnection, expression: unknown): Promise<unknown> {
  const tree = await parseSql(conn, "SELECT * FROM repeat(NULL, 1)");
  const fn = (selectNode(tree).from_table as SqlNode).function as SqlNode;
  (fn.children as unknown[])[0] = expression;
  const rows = await conn.runAndReadAll(await sqlText(conn, tree));
  return Object.values(rows.getRowObjectsJson()[0] ?? {})[0];
}
export async function constantExpression(conn: DuckDBConnection, value: string | string[]): Promise<unknown> {
  const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const sql = typeof value === "string" ? literal(value) : `[${value.map(literal).join(",")}]`;
  return (selectNode(await parseSql(conn, `SELECT ${sql}`)).select_list as unknown[])[0];
}
