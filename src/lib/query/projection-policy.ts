import type { DuckDBConnection } from "@duckdb/node-api";
import { ApiError, sqlRejected } from "@/lib/api/errors";
import { crsReferencesFile } from "./crs-policy.mjs";
import { CHECKED_CRS as FUNCTION, CHECKED_TRANSFORM as TYPED, REJECTED as MARKER } from "./crs-validator.mjs";
import { isSqlNode, parseSql, selectNode, writtenText, type SqlNode } from "./sql-tree";

export const PROJECTION_REJECTION = "File-referencing or unclear coordinate definitions are not accepted. Use a CRS identifier or an inline definition without files.";
/** The most text that the arguments given twice may come to, nested ones
 * included, which double with each step. */
const ROOM = 4 * 1024 * 1024;
/** The refusal of a definition that the check met as the statement ran. It may
 * be a value of a row, which says nothing about the text of the query. */
export function projectionRejection(error: unknown): ApiError | null {
  return error instanceof Error && error.message.includes(MARKER)
    ? new ApiError("sql_rejected", PROJECTION_REJECTION, 400) : null;
}

/** Called after the syntax-only file check, before any dynamic argument can
 * be evaluated. The wrapper preserves overload selection, including the
 * three-argument typed-geometry form whose last argument is a boolean.
 *
 * Where no source system is written, the engine takes the one in the
 * geometry's type, whatever gave it that: a cast, a function or a dataset. So
 * the type is asked for in the statement itself. The engine answers that when
 * it binds, and does not work the geometry out a second time. */
export async function guardProjectionValues(conn: DuckDBConnection, tree: SqlNode): Promise<boolean> {
  const templates = new Map<string, SqlNode>();
  let changed = false;
  let copied = 0;
  async function guarded(arg: unknown, geometry?: unknown): Promise<SqlNode> {
    copied += JSON.stringify([arg, geometry]).length;
    if (copied > ROOM) throw sqlRejected("The coordinate transformations in this query are nested too deeply. Put the inner ones in a WITH clause.");
    const check = geometry ? `${TYPED}(CAST(NULL AS VARCHAR), typeof(NULL))` : `${FUNCTION}(CAST(NULL AS VARCHAR))`;
    if (!templates.has(check)) templates.set(check, (selectNode(await parseSql(conn, `SELECT cast_to_type(main.${check}, NULL)`)).select_list as SqlNode[])[0]);
    const wrapper = structuredClone(templates.get(check)!);
    const args = wrapper.children as SqlNode[];
    const [value, type] = args[0].children as SqlNode[];
    // The name of a named argument goes to what now stands in its place.
    const unnamed = (part: unknown) => isSqlNode(part) ? { ...part, alias: "" } : part;
    value.child = unnamed(arg);
    if (geometry) type.children = [unnamed(geometry)];
    args[1] = unnamed(arg) as SqlNode;
    if (isSqlNode(arg)) wrapper.alias = arg.alias;
    return wrapper;
  }
  /** Written behind its geometry, as in `geom.name(…)`, a function has the
   * column where a schema stands. It becomes the first argument, as the engine
   * makes it when it binds. */
  async function geometryFirst(call: SqlNode, args: unknown[]): Promise<void> {
    const before = [call.catalog, call.schema].map((part) => String(part ?? "")).filter(Boolean);
    if (!before.length || ["main", "system", "system.main"].includes(before.join(".").toLowerCase())) return;
    const column = (selectNode(await parseSql(conn, "SELECT geom")).select_list as SqlNode[])[0];
    column.column_names = before;
    args.unshift(column);
    call.catalog = call.schema = "";
  }
  async function walk(value: unknown): Promise<void> {
    if (Array.isArray(value)) { for (const child of value) await walk(child); return; }
    if (!isSqlNode(value)) return;
    if (value.class === "TYPE" && String(value.type_name).toLowerCase() === "geometry" && Array.isArray(value.children)) {
      // A cast has no check as it runs, so its definition is written out.
      for (const modifier of value.children) {
        const written = writtenText(modifier);
        if (written === null || crsReferencesFile(written)) throw sqlRejected(PROJECTION_REJECTION);
      }
    }
    for (const child of Object.values(value)) await walk(child);
    const name = String(value.function_name).toLowerCase();
    if ((name === "st_transform" || name === "st_setcrs") && Array.isArray(value.children)) {
      // Which arguments a list of columns stands for is known only when it binds.
      if (value.children.some((arg) => isSqlNode(arg) && arg.type === "OPERATOR_UNPACK")) throw sqlRejected(PROJECTION_REJECTION);
      await geometryFirst(value, value.children);
      const args = value.children, written = args.length > 3 || writtenText(args[2]) !== null;
      for (let i = 1; i < Math.min(args.length, name === "st_transform" ? 3 : 2); i++) {
        const arg = args[i];
        if (crsReferencesFile(writtenText(arg) ?? "")) throw sqlRejected(PROJECTION_REJECTION);
        args[i] = await guarded(arg, i === 1 && name === "st_transform" && !written ? args[0] : undefined);
      }
      changed = true;
    }
  }
  await walk(tree);
  return changed;
}
