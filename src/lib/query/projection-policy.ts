import { DuckDBScalarFunction, VARCHAR, type DuckDBConnection } from "@duckdb/node-api";
import { ApiError } from "@/lib/api/errors";
import { crsReferencesFile, typeReferencesFile } from "./crs-policy";
import { isSqlNode, parseSql, selectNode, type SqlNode } from "./sql-tree";

export const PROJECTION_REJECTION = "File-referencing or unclear coordinate definitions are not accepted. Use a CRS identifier or an inline definition without files.";
const MARKER = "__dezfil_projection_file_rejected__";
/** The check of a definition, and the one that looks at a geometry's type too.
 * A column that nobody named is named by the statement that is run. So a call
 * that is checked by its definitions alone keeps to the first one. */
const FUNCTION = "__dezfil_checked_crs", TYPED = "__dezfil_checked_transform";
/** The most text that the arguments given twice may come to, nested ones
 * included, which double with each step. */
const ROOM = 4 * 1024 * 1024;
export function projectionRejection(error: unknown): ApiError | null {
  return error instanceof Error && error.message.includes(MARKER)
    ? new ApiError("sql_rejected", PROJECTION_REJECTION, 400) : null;
}

/** Install once on the hardened instance before lockdown. These pure identity
 * functions validate the exact value handed to the native projection parser,
 * and beside it the type of the geometry that brings its own system along.
 * They have no filesystem access and grant no exemption to the SQL guard. */
export function registerCrsValidator(conn: DuckDBConnection): void {
  for (const name of [FUNCTION, TYPED]) conn.registerScalarFunction(DuckDBScalarFunction.create({
    name, parameterTypes: name === TYPED ? [VARCHAR, VARCHAR] : [VARCHAR], returnType: VARCHAR,
    mainFunction(info, input, output) {
      const values = input.getColumnVector(0), types = name === TYPED ? input.getColumnVector(1) : null;
      for (let row = 0; row < input.rowCount; row++) {
        const value = values.getItem(row);
        if (typeof value === "string" && crsReferencesFile(value) || types && typeReferencesFile(String(types.getItem(row)))) { info.setError(MARKER); return; }
        output.setItem(row, value);
      }
      output.flush();
    },
  }));
}

/** The text of an argument that is one as it stands. */
const constantText = (arg: unknown): string | null =>
  isSqlNode(arg) && arg.class === "CONSTANT" && isSqlNode(arg.value) && typeof arg.value.value === "string" ? arg.value.value : null;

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
    if (copied > ROOM) throw new ApiError("sql_rejected", "The coordinate transformations in this query are nested too deeply. Put the inner ones in a WITH clause.", 400);
    const check = geometry ? `${TYPED}(CAST(NULL AS VARCHAR), typeof(NULL))` : `${FUNCTION}(CAST(NULL AS VARCHAR))`;
    if (!templates.has(check)) templates.set(check, (selectNode(await parseSql(conn, `SELECT cast_to_type(main.${check}, NULL)`)).select_list as SqlNode[])[0]);
    const wrapper = structuredClone(templates.get(check)!);
    const args = wrapper.children as SqlNode[];
    const [value, type] = args[0].children as SqlNode[];
    value.child = arg;
    if (geometry) type.children = [geometry];
    args[1] = arg as SqlNode;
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
    if (value.type === "UNBOUND_TYPE_INFO" && String(value.name).toLowerCase() === "geometry" && Array.isArray(value.user_type_modifiers)) {
      for (const modifier of value.user_type_modifiers) {
        if (isSqlNode(modifier) && typeof modifier.value === "string" && crsReferencesFile(modifier.value)) throw new ApiError("sql_rejected", PROJECTION_REJECTION, 400);
      }
    }
    for (const child of Object.values(value)) await walk(child);
    const name = String(value.function_name).toLowerCase();
    if ((name === "st_transform" || name === "st_setcrs") && Array.isArray(value.children)) {
      // Which arguments a list of columns stands for is known only when it binds.
      if (value.children.some((arg) => isSqlNode(arg) && arg.type === "OPERATOR_UNPACK")) throw new ApiError("sql_rejected", PROJECTION_REJECTION, 400);
      await geometryFirst(value, value.children);
      const args = value.children, written = args.length > 3 || constantText(args[2]) !== null;
      for (let i = 1; i < Math.min(args.length, name === "st_transform" ? 3 : 2); i++) {
        const arg = args[i];
        if (crsReferencesFile(constantText(arg) ?? "")) throw new ApiError("sql_rejected", PROJECTION_REJECTION, 400);
        args[i] = await guarded(arg, i === 1 && name === "st_transform" && !written ? args[0] : undefined);
      }
      changed = true;
    }
  }
  await walk(tree);
  return changed;
}
