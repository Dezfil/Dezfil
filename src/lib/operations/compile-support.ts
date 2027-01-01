import type { DatasetScope } from "@/lib/query/access";
import { tableRef, type InputTable } from "./input-ref";
export { tableRef, bindingKey, type InputTable } from "./input-ref";
import type { DuckDBConnection } from "@duckdb/node-api";
import { classifyReference, registryTable, resolveParameter } from "@/lib/query/bindings";
import { namespaceFor } from "@/lib/query/namespace";
import { namedSql } from "@/lib/query/named-sql";
import { qualifiedNameParts } from "@/lib/query/qualified-name";
import { ApiError } from "@/lib/api/errors";
import { counted } from "@/lib/counted";
import { mayChooseGeometry } from "@/lib/geometry/eligibility";
import { boundedEvaluation } from "@/lib/query/bounded";
import { GROUND_METRES_MAX, type OperationDef } from "./catalog";
import { headed, spokenOf } from "./parameter-words";
import { noList, refuseSetting, required } from "./setting-refusal";
import { ident } from "@/lib/ingest/ingest";
import { settingDefinition } from "@/lib/settings/catalogue";
import type { NumericSettingKey } from "@/lib/settings/numeric";
import { serverAdvice, settingRemedy } from "@/lib/settings/remedy";
import type { DataTable } from "@/lib/metadata/tables";
import { resolveMeasurementCrs, type Extent, type MeasurementCrs } from "./measurement";
import { requireColumn } from "./table-verbs";
import type { CarriedField, ColumnType } from "./spatial-join";

/**
 * What every verb's admission needs, in one place.
 *
 * **Extracted from `compile.ts`**, which adds the three verbs with the most
 * admission surface in the phase. That module was at 851 lines and is the next
 * monolith after the four the decomposition habit names; three more verbs
 * compiled inside it would have pushed it past a thousand. Nothing here
 * changed on the way out — it is the same code, imported by the compiler it
 * came from and by the statistics compiler beside it.
 *
 * What belongs here is the part that is *about admission itself*: reading a
 * parameter, resolving a named table, checking a column exists, refusing a
 * geometry class the verb does not take, and resolving the projection a
 * measured verb measures in. What does not belong here is any verb's own
 * meaning.
 */

export { listOf, noList, oneChoice, oneColumn, oneTable, refuseSetting, required } from "./setting-refusal";

export function str(params: Record<string, unknown>, key: string): string {
  return typeof params[key] === "string" ? (params[key] as string) : "";
}

/** Read a table the caller named, or say which one it could not find. Whether
 * it is hidden from the caller or not there at all is not said: both are the
 * same to them. */
export function inputTable(scope: DatasetScope, name: string, parameter: string): InputTable {
  const { resolution } = resolveParameter(namespaceFor(scope), name);
  if (resolution.status !== "bound") {
    throw new ApiError(
      "not_found",
      `The table "${name}" is not available. It may have been deleted or renamed, or it is not shared with you. Choose another one.`,
      404,
      { parameter },
    );
  }
  const { dataset } = resolution;
  const qualified = classifyReference(qualifiedNameParts(name) ?? [name]).form === "qualified";
  const ref = qualified ? `${ident(dataset.ownerSqlName!)}.${ident(dataset.name)}` : ident(dataset.name);
  const key = qualified ? `${dataset.ownerSqlName}.${dataset.name}`.toLowerCase() : dataset.name.toLowerCase();
  return { ...registryTable(dataset), ref, key, mayChooseGeometry: mayChooseGeometry(scope, dataset) };
}

/** A probe of one input, compiled in the evaluation's namespace. */
async function probe(conn: DuckDBConnection, sql: string): Promise<string> {
  return namedSql(conn, sql);
}

/** The columns and types the engine reports for a registered table. */
export async function columnsOf(scope: DatasetScope, table: DataTable): Promise<ColumnType[]> {
  return boundedEvaluation(async (conn) => {
    const described = await conn.runAndReadAll(
      `DESCRIBE ${await probe(conn, `SELECT * FROM ${tableRef(table)}`)}`,
    );
    return (
      described.getRowObjects() as unknown as {
        column_name: string;
        column_type: string;
      }[]
    ).map((c) => ({ name: String(c.column_name), type: String(c.column_type) }));
  }, { scope, again: true });
}

/**
 * Read the list of calculations without flattening it.
 *
 * A malformed entry is refused here rather than reaching the validator as
 * `undefined`, because the validator's messages are about *choices a user
 * made* and would misdescribe a structurally wrong request.
 */
export function carriedFields(value: unknown): CarriedField[] {
  // Whether something has to be there is said by the join, which knows why.
  if (noList(value)) return [];
  if (!Array.isArray(value)) refuseSetting("carry", "What to bring over must be a list.");
  return value.map((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new ApiError(
        "invalid_request",
        `Value ${i + 1} to bring over must be an object with an "aggregate", and a ` +
          `"field" for every aggregate except count.`,
        400,
        { parameter: "carry" },
      );
    }
    const e = entry as Record<string, unknown>;
    return {
      aggregate: e.aggregate as CarriedField["aggregate"],
      ...(typeof e.field === "string" ? { field: e.field } : {}),
      ...(typeof e.as === "string" ? { as: e.as } : {}),
    };
  });
}

/** The column a measured verb works on, or the refusal of a table without one. */
export function geometryToMeasure(table: DataTable, verb: string): string {
  if (table.geometryColumn) return table.geometryColumn;
  // Of the tools with two tables, each has been held to its shapes by now.
  refuseSetting("input", `"${table.name}" has no geometry column, so ${verb} has nothing to measure.`);
}

export async function extentOf(scope: DatasetScope, table: DataTable, verb: string): Promise<Extent> {
  const geom = ident(geometryToMeasure(table, verb));
  const bounds = await boundedEvaluation(async (conn) => {
    const reader = await conn.runAndReadAll(await probe(conn,
      `SELECT ST_XMin(e) AS min_lon, ST_YMin(e) AS min_lat,
              ST_XMax(e) AS max_lon, ST_YMax(e) AS max_lat
       FROM (SELECT ST_Extent_Agg(${geom}) AS e FROM ${tableRef(table)}
             WHERE ${geom} IS NOT NULL)`,
    ));
    return reader.getRowObjects()[0] as Record<string, unknown> | undefined;
  }, { scope, again: true });
  const raw = [
    bounds?.min_lon,
    bounds?.min_lat,
    bounds?.max_lon,
    bounds?.max_lat,
  ];
  if (raw.some((value) => value === null || value === undefined)) {
    throw new ApiError(
      "invalid_request",
      `"${table.name}" has no readable extent, so there is nothing to ` +
        `measure; it may hold no rows with geometry.`,
      400,
    );
  }
  const [minLon, minLat, maxLon, maxLat] = raw.map(Number);
  if ([minLon, minLat, maxLon, maxLat].some((n) => !Number.isFinite(n))) {
    throw new ApiError(
      "invalid_request",
      `"${table.name}" has no readable extent, so there is nothing to ` +
        `measure; it may hold no rows with geometry.`,
      400,
    );
  }
  return { minLon, minLat, maxLon, maxLat };
}

/** Stands in for a projection nobody asked the data for. A statement built
 * with it is checked and thrown away, never run. */
export const UNMEASURED: MeasurementCrs = { crs: "", local: true };

/** Which inputs carry an assumed rather than a declared CRS. */
export const assumedCrsOf = (tables: DataTable[]): string[] =>
  tables.filter((t) => t.crsAssumed).map((t) => t.name);

/** The ceiling's refusal, shared so the buffer's own check says the same
 * sentence. */
export function refusePastCeiling(operation: OperationDef, key: string, value: number): void {
  if (value <= GROUND_METRES_MAX) return;
  refuseSetting(key, `${headed(spokenOf(operation, key))} must be at most ${GROUND_METRES_MAX.toLocaleString("en-US")} metres. No two points on the ground are farther apart.`);
}

export function metres(
  params: Record<string, unknown>,
  key: string,
  operation: OperationDef,
  needed: boolean,
): number | null {
  const value = params[key];
  if (value === undefined || value === null || value === "") {
    if (needed) required(operation, key);
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    refuseSetting(key, `${headed(spokenOf(operation, key))} must be a number of metres, more than 0.`);
  }
  refusePastCeiling(operation, key, value);
  return value;
}

/** A tool that asks a provider may spend a request on every row, and its run
 * has to end in time. `lower` are the settings that let a run take more: they
 * are for whoever has a provider of their own. */
export function refusePastBudget(table: DataTable, most: number, lower: [NumericSettingKey, NumericSettingKey]): void {
  const rows = table.rowCount ?? 0;
  if (rows <= most) return;
  const [pace, answer] = lower.map((key) => `"${settingDefinition(key).label}"`);
  refuseSetting("input",
    `"${table.name}" has ${counted(rows, "row")}, and ${most > 0 ? `one run takes at most ${most.toLocaleString("en-US")}` : "a run has no time for a single one"}: each row can need a request, and the run has to end in time. ` +
      (most > 0 ? `Filter the table first. ` : "") + serverAdvice(`With a provider of your own, it takes more once ${pace} and ${answer} are lower. `, "") +
      settingRemedy("operationTimeoutS"),
  );
}

/** The columns a caller named, checked against the table's own. */
export async function fields(
  scope: DatasetScope,
  table: DataTable,
  value: unknown,
  role: string,
  /** The setting that names them. */
  parameter: string,
  { allowGeometry = true }: { allowGeometry?: boolean } = {},
): Promise<string[]> {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  const columns = (await columnsOf(scope, table)).map((c) => c.name);
  return list.map((entry) => {
    if (typeof entry !== "string") {
      refuseSetting(parameter, `Each ${role} must be the name of a column.`);
    }
    const column = requireColumn(table, columns, entry, role, parameter);
    if (
      !allowGeometry &&
      table.geometryColumn &&
      column.toLowerCase() === table.geometryColumn.toLowerCase()
    ) {
      // Grouping by geometry would put a geometry column in the output of a
      // verb whose catalog entry declares it has none — and the drawer, which
      // reads that declaration, would have disabled *On the map* for a result
      // that then has a shape.
      refuseSetting(parameter, `Grouping by "${column}" would group by geometry, and this operation answers a table without any. Group by an attribute instead.`);
    }
    return column;
  });
}

/**
 * The extent a measured verb resolves its projection from.
 *
 * **Every input it will measure across, not the first one.** A projection
 * centred on the left table alone measures a right table far from it with a
 * stretched scale, so the operation would answer a plausible wrong distance
 * where it should have refused: the exact distortion the width bound exists
 * to prevent. Every input counts toward the extent the projection centres on
 * and the bound is checked against.
 */
export async function crsFor(
  scope: DatasetScope,
  tables: DataTable[],
  verb: string,
  /** False for a check that reads no rows: the extent is a scan of every one. */
  rows = true,
): Promise<MeasurementCrs> {
  if (!rows) {
    for (const table of tables) geometryToMeasure(table, verb);
    return UNMEASURED;
  }
  const extents = await Promise.all(tables.map((t) => extentOf(scope, t, verb)));
  const combined = extents.reduce((a, b) => ({
    minLon: Math.min(a.minLon, b.minLon),
    minLat: Math.min(a.minLat, b.minLat),
    maxLon: Math.max(a.maxLon, b.maxLon),
    maxLat: Math.max(a.maxLat, b.maxLat),
  }));
  return resolveMeasurementCrs(combined, "distance");
}

/**
 * Turn an operation and its parameters into the SQL that will run.
 *
 * Every verb the catalog lists is handled here, and an unhandled one is a
 * coded refusal rather than a crash — the catalog and this switch are the two
 * halves of one promise, and the one that fails loudly is the safe one.
 */
