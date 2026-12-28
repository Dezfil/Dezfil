import { guardProjectionValues } from "./projection-policy";
import { CATALOG_COLUMNS, inspectCatalogues, narrowCatalogues } from "./catalogue-policy";
import type { DuckDBConnection } from "@duckdb/node-api";
import { ApiError } from "@/lib/api/errors";
import { qualifiedNameParts } from "./qualified-name";
import { constantArgument, constantExpression, foldName, isSqlNode, namesWithin, readTree, sqlTextToRead, type SqlNode } from "./sql-tree";
import { mountPlanOf } from "./mount-plan";
import { classifyReference } from "./reference-forms";

const REJECTION = "Queries must use named datasets. File access and engine path discovery are not accepted.";
function refuse(): never { throw new ApiError("sql_rejected", REJECTION, 400); }
export const READ_ONLY_REJECTION =
  "Only read-only SELECT queries are accepted. Statements that change data " +
  "or schema, alter settings, load extensions, attach databases, or write " +
  "files are rejected.";
// What a statement that only reads is made of. The engine calls a statement a
// SELECT when a WITH clause in it inserts, deletes or copies to a file.
// Keep the list explicit: an engine upgrade cannot silently add another.
const QUERIES = new Set(["SELECT_NODE", "SET_OPERATION_NODE", "RECURSIVE_CTE_NODE"]);
const READING_SHAPES = new Set([
  "SELECT_NODE", "SET_OPERATION_NODE", "RECURSIVE_CTE_NODE",
  "BASE_TABLE", "SUBQUERY", "JOIN", "TABLE_FUNCTION", "EXPRESSION_LIST", "EMPTY", "PIVOT", "SHOW_REF",
  "ORDER_MODIFIER", "LIMIT_MODIFIER", "DISTINCT_MODIFIER",
]);
/** Expressions have a class, and the terms of an ORDER BY what they order by;
 * every other part of a statement has its shape as its type. What stands where
 * a query does, or calls itself one, is one that reads, whatever else it says
 * of itself. */
const onlyReads = (node: SqlNode): boolean =>
  !("qualified_name" in node)
  && (!/_NODE$/i.test(String(node.type)) || QUERIES.has(String(node.type)))
  && [node.node, node.query_node].every((query) => query === undefined || query === null || (isSqlNode(query) && QUERIES.has(String(query.type))))
  && (typeof node.type !== "string" || node.class !== undefined || node.expression !== undefined || READING_SHAPES.has(node.type));
/** How many functions, as in `lambda x: …`, may be written inside one another.
 * The engine goes through each of them twice when it binds, so every one more
 * doubles what the query takes, in memory that its limit does not count. */
const FUNCTIONS_INSIDE = 12;
function refuseDeepFunctions(value: unknown, depth = 0): void {
  if (Array.isArray(value)) { for (const child of value) refuseDeepFunctions(child, depth); return; }
  if (!isSqlNode(value)) return;
  if (depth > FUNCTIONS_INSIDE) throw new ApiError("sql_rejected", `More than ${FUNCTIONS_INSIDE} functions are written inside one another. Put the inner ones in a WITH clause.`, 400);
  // What stands before an arrow is a name, or a JSON value: `a->'b'->'c'`.
  for (const [key, child] of Object.entries(value)) refuseDeepFunctions(child, value.class === "LAMBDA" && key === "expr" ? depth + 1 : depth);
}
// These table functions cannot bind a file, execute SQL, or reveal engine paths.
// Keep the list explicit: an engine upgrade cannot silently add a new reader.
const SAFE_TABLE_FUNCTIONS = new Set([
  "summary", "range", "generate_series", "repeat", "repeat_row", "unnest", "json_each", "json_tree",
  "st_generatepoints", "st_drivers", "duckdb_columns", "duckdb_constraints", "duckdb_dependencies",
  "duckdb_keywords", "duckdb_optimizers", "duckdb_schemas", "duckdb_sequences",
  "duckdb_types", "duckdb_coordinate_systems",
  "pragma_collations", "pragma_database_size", "pragma_platform", "pragma_user_agent", "pragma_version",
  "pg_timezone_names", "icu_calendar_names", "test_all_types", "test_vector_types",
]);
export const NAMED_TABLE_FUNCTIONS = new Set(["query_table", "pragma_show", "pragma_table_info", "pragma_storage_info", "duckdb_table_sample", "histogram", "histogram_values"]);
/** What may be said by its name to one of them, beside what it reads. */
const READER_OPTIONS = new Set(["by_name", "col_name", "bin_count", "technique"]);
const FORBIDDEN = new Set([
  "sql_auto_complete", "pg_get_viewdef", "current_query", "getenv", "getvariable",
  "duckdb_external_file_cache", "duckdb_temporary_files", "duckdb_logs", "duckdb_logs_parsed", "duckdb_log_contexts",
  "duckdb_secrets", "duckdb_secret_types", "which_secret", "duckdb_variables", "duckdb_prepared_statements",
  "pg_prepared_statements", "pg_proc", "duckdb_profiling_settings",
  "glob", "sniff_csv", "shapefile_meta",
  // An aggregate's inner state, made from a value the statement chose.
  "to_aggregate_state",
  // It plans a statement given as a text, which nothing here has checked.
  "json_serialize_plan",
]);
const SAFE_SETTINGS = new Set([
  "memory_limit", "max_memory", "threads", "worker_threads", "timezone", "calendar", "default_order", "default_null_order",
  "enable_external_access", "autoload_known_extensions", "autoinstall_known_extensions", "lock_configuration",
]);
function forbiddenFunction(name: string): boolean {
  return FORBIDDEN.has(name) || /^(read_|st_read|parquet_|__internal_)/.test(name);
}
function catalogKey(name: string, schema = ""): string {
  return schema === "information_schema" ? `${schema}.${name}` : name;
}
async function ownRelation(conn: DuckDBConnection, name: string, schema: string, catalog: string): Promise<boolean> {
  if (!catalog && schema && mountedBinding(conn, [schema, name])) return true;
  if (!["", "main", "memory", "temp"].includes(schema) || !["", "memory", "temp"].includes(catalog.toLowerCase())) return false;
  const rows = await conn.runAndReadAll("SELECT view_name FROM duckdb_views() WHERE database_name = 'temp' AND schema_name = 'main' AND NOT internal AND lower(view_name) = ?", [name.toLowerCase()]);
  return rows.getRowObjects().some(row => foldName(String(row.view_name)) === foldName(name));
}
/** A name this evaluation's own registration bound to a dataset: another
 * owner's `<sql name>.<dataset>` as a qualified name or as its one quoted
 * mount name, never a name a statement could mint for itself. A plan that
 * only reads names admits every qualified name, since it binds none. */
function mountedBinding(conn: DuckDBConnection, parts: string[]): boolean {
  const plan = mountPlanOf(conn);
  if (!plan) return false;
  const classified = classifyReference(parts);
  if (classified.form !== "qualified") return false;
  return plan.analysis === true || plan.qualified.has(`${classified.qualifier}.${classified.name}`);
}
async function tableTarget(conn: DuckDBConnection, target: string, ctes: ReadonlySet<string>, catalogues: Set<string>): Promise<void> {
  const parts = qualifiedNameParts(target);
  if (!parts || parts.length > 3) refuse();
  const name = parts.at(-1)!, schema = parts.length > 1 ? parts.at(-2)!.toLowerCase() : "";
  const catalog = parts.length > 2 ? parts[0].toLowerCase() : "";
  // A dynamic string such as main.parquet could be either a qualified dataset
  // or file shorthand. Resolve only catalogue identity, never the file target.
  if (parts.length > 1 && /\.(csv|tsv|txt|tab|parquet|json|jsonl|ndjson|geojson|duckdb|db|sqlite|shp|gpkg|fgb|gz|zst|zip)$/i.test(target) && !await ownRelation(conn, name, schema, catalog)) refuse();
  await baseTarget(conn, name, schema, catalog, ctes, catalogues);
}
async function baseTarget(conn: DuckDBConnection, written: string, schema: string, catalog: string, ctes: ReadonlySet<string>, catalogues: Set<string>): Promise<void> {
  // The engine takes a name that it does not find for a file. So no name that
  // could be the path of one gets there, not even that of a WITH clause: what
  // it can see is for the engine to say, and a mistake here would open a file.
  if ([written, schema, catalog].some(part => /[\\/]/.test(part))) refuse();
  if (!schema && !catalog && ctes.has(foldName(written))) return;
  const name = written.toLowerCase();
  // Registered dataset names cannot contain these characters. A quoted CTE
  // can, and so can one mount: another owner's dataset under its single
  // quoted name, admitted only as a binding this evaluation registered.
  const local = ["", "main"].includes(schema) && ["", "memory", "temp"].includes(catalog.toLowerCase());
  if (!(local && /^[^\\/:*?\[\]]+$/.test(name) && mountedBinding(conn, [name]))) {
    if ([name, schema, catalog].some(part => /[.\\/:*?\[\]]/.test(part))) refuse();
  }
  const key = catalogKey(name, schema);
  if ((FORBIDDEN.has(key) || Object.hasOwn(CATALOG_COLUMNS, key)) && !await ownRelation(conn, written, schema, catalog)) {
    if (FORBIDDEN.has(key)) refuse();
    catalogues.add(key);
  }
}

/** Validate parsed syntax before folding any expression. Dynamic SQL is then
 * recursively compiled and frozen as a literal, so execution cannot choose a
 * different target after admission. No user file target reaches a binder. */
export async function enforceFilePolicy(
  conn: DuckDBConnection,
  tree: SqlNode,
  nestedSql: (sql: string) => Promise<string>,
): Promise<boolean> {
  const sources = new Map<SqlNode, Set<string>>();
  let changed = false;
  refuseDeepFunctions(tree);
  async function walk(value: unknown, dynamic: boolean, ctes: ReadonlySet<string> = new Set()): Promise<void> {
    if (Array.isArray(value)) { for (const child of value) await walk(child, dynamic, ctes); return; }
    if (!isSqlNode(value)) return;
    if (!onlyReads(value)) throw new ApiError("sql_rejected", READ_ONLY_REJECTION, 400);
    const inner = new Set(ctes);
    const entries = isSqlNode(value.cte_map) ? value.cte_map.map : null;
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (!isSqlNode(entry)) continue;
        await walk(entry.value, dynamic, inner); inner.add(foldName(String(entry.key)));
      }
    }
    // The engine is given the description that was checked, not the SHOW.
    if (value.type === "SHOW_REF" && value.show_type === "SHOW") { value.show_type = "DESCRIBE"; changed = true; }
    const catalogues = sources.get(value) ?? new Set<string>();
    if (value.type === "BASE_TABLE") await baseTarget(conn, String(value.table_name), String(value.schema_name ?? "").toLowerCase(), String(value.catalog_name ?? ""), inner, catalogues);
    if (typeof value.function_name === "string") {
      const name = value.function_name.toLowerCase();
      if (forbiddenFunction(name)) refuse();
    }
    if (value.type === "TABLE_FUNCTION" && isSqlNode(value.function)) {
      const name = String(value.function.function_name).toLowerCase();
      if ([value.function.schema, value.function.catalog].some(part => /[\\/]/.test(String(part ?? "")))) refuse();
      if (Object.hasOwn(CATALOG_COLUMNS, name)) catalogues.add(name);
      else if (!SAFE_TABLE_FUNCTIONS.has(name) && !NAMED_TABLE_FUNCTIONS.has(name) && name !== "query" && name !== "json_execute_serialized_sql") refuse();
    }
    if (catalogues.size) sources.set(value, catalogues);
    // Validate children first, including scalar calls inside computed targets.
    for (const [key, child] of Object.entries(value)) if (key !== "cte_map") await walk(child, dynamic, namesWithin(value, key, inner));
    if (!dynamic) return;
    if (typeof value.function_name === "string" && value.function_name.toLowerCase() === "current_setting") {
      const args = value.children as unknown[];
      const setting = await constantArgument(conn, args[0]);
      if (typeof setting !== "string" || !SAFE_SETTINGS.has(setting.toLowerCase())) refuse();
      args[0] = await constantExpression(conn, setting); changed = true;
    }
    if (value.type !== "TABLE_FUNCTION" || !isSqlNode(value.function)) return;
    const fn = value.function, name = String(fn.function_name).toLowerCase(), args = fn.children as unknown[];
    if ((NAMED_TABLE_FUNCTIONS.has(name) || name === "query" || name === "json_execute_serialized_sql") && args.length) {
      // What is read stands first and without a name. Everything here and in
      // the compiler goes by that place.
      const names = args.map(arg => isSqlNode(arg) ? String(arg.alias ?? "").toLowerCase() : "");
      if (names[0] || names.some(given => given && !READER_OPTIONS.has(given))) refuse();
      const resolved = await constantArgument(conn, args[0]);
      if (name === "json_execute_serialized_sql" && typeof resolved === "string") {
        // Deserialize as data, then admit the carried SQL under the same policy.
        const serialized = readTree(resolved);
        if (serialized.error !== false) refuse();
        await enforceFilePolicy(conn, serialized, nestedSql);
        const nested = await sqlTextToRead(conn, JSON.stringify(serialized));
        fn.function_name = "query"; fn.schema = ""; fn.catalog = "";
        args[0] = await constantExpression(conn, await nestedSql(nested)); changed = true;
      } else if (name === "query" && typeof resolved === "string") {
        args[0] = await constantExpression(conn, await nestedSql(resolved)); changed = true;
      } else if (NAMED_TABLE_FUNCTIONS.has(name) && (typeof resolved === "string" || (Array.isArray(resolved) && resolved.every(v => typeof v === "string")))) {
        for (const target of typeof resolved === "string" ? [resolved] : resolved) await tableTarget(conn, target, inner, catalogues);
        if (catalogues.size) {
          // Rows of several relations stand under the names of the first one.
          if (Array.isArray(resolved) && resolved.length > 1) refuse();
          sources.set(value, catalogues);
        }
        args[0] = await constantExpression(conn, resolved); changed = true;
      } else refuse();
    }
  }
  await walk(tree, false);
  changed = await guardProjectionValues(conn, tree) || changed;
  inspectCatalogues(tree, sources, refuse);
  await walk(tree, true);
  inspectCatalogues(tree, sources, refuse);
  await narrowCatalogues(conn, sources, refuse);
  return changed || sources.size > 0;
}
