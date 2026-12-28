import type { DuckDBConnection } from "@duckdb/node-api";
import { ApiError } from "@/lib/api/errors";
import { parseSqlJson } from "./sql-json";
import { sameStatement } from "./same-statement";
import { wrappable } from "./compile";
export type SqlNode = Record<string, unknown>;
export const isSqlNode = (value: unknown): value is SqlNode => typeof value === "object" && value !== null && !Array.isArray(value);
export async function parseSql(conn: DuckDBConnection, sql: string): Promise<SqlNode> {
  const rows = await conn.runAndReadAll("SELECT json_serialize_sql(?::VARCHAR) AS j", [sql]);
  return readTree(String(rows.getRowObjects()[0].j));
}

/** A shape of the engine's that says a name in a way nothing here can read. */
class Unreadable extends Error {}

/**
 * A serialized statement as every reader takes it, the engine's own and one a
 * person wrote.
 *
 * The engine says some things twice: a name as a path beside its catalogue,
 * schema and name, and a call's arguments with their names beside each
 * argument's alias. It obeys the first of each pair. Whoever checked or
 * changed the second alone would check one name and let another run, so the
 * first is written into the second here and taken out. The engine reads a tree
 * without it the same way.
 */
export function readTree(json: string): SqlNode {
  const tree: unknown = parseSqlJson(json);
  try {
    if (!isSqlNode(tree)) throw new Unreadable("The serialized statement is not an object.");
    sayOnce(tree);
    return tree;
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return { error: true, error_type: "parser", error_message: error.message };
  }
}

function sayOnce(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(sayOnce); return; }
  if (!isSqlNode(value)) return;
  if ("qualified_name" in value) {
    const path = isSqlNode(value.qualified_name) ? value.qualified_name.path : null;
    const own = ["table_name", "type_name", "function_name"].find((key) => key in value);
    if (!Array.isArray(path) || !path.every((part) => typeof part === "string")) throw new Unreadable("The serialized statement names something in an unknown way.");
    if (path.length > 3) throw new Unreadable(`"${path.join(".")}" has too many parts. A name is written as catalog.schema.name at most.`);
    // What has a name nowhere else keeps the path. Only statements that write
    // have such parts, and the guard refuses each part that still has one.
    if (own) {
      const parts = [...Array<string>(3 - path.length).fill(""), ...path];
      (own === "table_name" ? ["catalog_name", "schema_name", own] : ["catalog", "schema", own]).forEach((key, i) => { value[key] = parts[i]; });
      delete value.qualified_name;
    }
  }
  if ("arguments" in value) {
    if (!Array.isArray(value.arguments)) throw new Unreadable("The serialized statement lists arguments in an unknown way.");
    value.children = value.arguments.map((argument: unknown) => {
      if (!isSqlNode(argument) || !isSqlNode(argument.expression)) throw new Unreadable("The serialized statement lists arguments in an unknown way.");
      argument.expression.alias = argument.name ?? "";
      return argument.expression;
    });
    delete value.arguments;
  }
  // A place the engine does not know is a number past what a place can be.
  if ("query_location" in value && typeof value.query_location !== "number") delete value.query_location;
  if (value.type === "SHOW_REF" && value.show_type === "SHOW") describeShown(value);
  Object.values(value).forEach(sayOnce);
}

/** `SHOW roads` names a table as `DESCRIBE roads` does, but in the name of the
 * SHOW itself, and falls back to a setting of the engine. It becomes the
 * description, whose table stands where every reader looks for one. */
function describeShown(show: SqlNode): void {
  if (!isSqlNode(show.query)) show.query = {
    type: "SELECT_NODE", modifiers: [], cte_map: { map: [] }, select_list: [{ class: "STAR", type: "STAR" }],
    from_table: { type: "BASE_TABLE", alias: "", sample: null, catalog_name: show.catalog_name, schema_name: show.schema_name, table_name: show.table_name },
    where_clause: null, group_expressions: [], group_sets: [], aggregate_handling: "STANDARD_HANDLING", having: null, sample: null, qualify: null,
  };
  show.catalog_name = show.schema_name = show.table_name = "";
}

/** The text of a string that stands written in the statement. */
export const writtenText = (expression: unknown): string | null =>
  isSqlNode(expression) && expression.class === "CONSTANT" && isSqlNode(expression.literal)
    && expression.literal.kind === "STRING" && typeof expression.literal.text === "string" ? expression.literal.text : null;

/** A tree as SQL to run. The engine writes some names out without their quotes,
 * and what stands in such a name would then run, though nothing has checked it.
 * So the text is read again, and is refused unless it says what the tree does. */
export async function sqlText(conn: DuckDBConnection, tree: SqlNode): Promise<string> {
  const rows = await conn.runAndReadAll("SELECT s, json_serialize_sql(s) AS j FROM (SELECT json_deserialize_sql(?::JSON) AS s)", [JSON.stringify(tree)]);
  const { s, j } = rows.getRowObjects()[0];
  if (!sameStatement(tree, readTree(String(j)))) throw misread();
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
  const [alone, inside, around] = ["alone", "inside", "around"].map((name) => readTree(String(rows.getRowObjects()[0][name])));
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
