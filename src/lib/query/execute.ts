import type { DatasetScope } from "@/lib/query/access";
import { readBudgetedRows } from "./budget-reader";
import { ResultBudget, jsonBytes } from "./result-budget";
import { limits } from "@/lib/limits";
import { ApiError } from "@/lib/api/errors";
import { namedSql } from "./named-sql";
import { wrappable } from "./compile";
import { enginePosition, QUERY_AT_FAULT, refusedForItsText, sqlError } from "./engine-message";
import { mountPlanOf } from "./mount-plan";
import {
  boundedEvaluation,
  isOutOfMemory,
  type EvaluationOptions,
} from "./bounded";

export interface QueryResult {
  columns: { name: string; type: string }[];
  /** Exact total row count of the full result (spec: Query). */
  rowCount: number;
  /** First rows, capped at the documented preview limit. Geometry cells
   * are WKT text by default, or GeoJSON geometry objects when the caller
   * asked for `geometry: "geojson"`. */
  preview: Record<string, unknown>[];
  previewTruncated: boolean;
  runtimeMs: number;
}

/** How geometry columns travel in the preview: WKT text, the
 * historical default every caller already reads, or parsed GeoJSON
 * geometry objects for a caller that wants to draw the rows. */
export type GeometryEncoding = "wkt" | "geojson";
export const GEOMETRY_ENCODINGS: readonly GeometryEncoding[] = [
  "wkt",
  "geojson",
];
export function isGeometryEncoding(value: unknown): value is GeometryEncoding {
  return (GEOMETRY_ENCODINGS as readonly unknown[]).includes(value);
}

export interface QueryOptions extends Omit<EvaluationOptions, "scope"> {
  geometry?: GeometryEncoding;
}

function ident(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

export async function executeQuery(
  scope: DatasetScope,
  submittedSql: string,
  options: QueryOptions = {},
): Promise<QueryResult> {
  const encoding: GeometryEncoding = options.geometry ?? "wkt";
  return boundedEvaluation(async (conn, bounds) => {
    // The statement as named here, never kept: a second run names it afresh.
    const sql = await namedSql(conn, submittedSql);

    const started = Date.now();
    // Wrap as a subquery to count and preview uniformly; a trailing
    // semicolon (accepted as one statement by the guard) would break that.
    const sub = `(${wrappable(sql)}) AS q`;
    // The probe's opening text — what the engine quotes ahead of the user's
    // SQL on line one, and what a reported caret is mapped through.
    const probePrefix = "DESCRIBE SELECT * FROM (";
    // Until the engine has read the query and bound its names, a refusal can
    // be about its text. After that it is about the work.
    let read = false;
    try {
      // Preserve the existing diagnostic coordinates before adding accounting
      // projections. Preparation binds types; it does not evaluate row values.
      const diagnostic = await conn.prepare(`${probePrefix.slice(0, -1)}${sub}`);
      diagnostic.destroySync();
      read = true;
      const budget = new ResultBudget();
      budget.take(jsonBytes({ columns: [], rowCount: 0, preview: [], previewTruncated: true, runtimeMs: 0 }));
      // Schema is part of the answer, not a data cell. It uses the same
      // incremental reader without the per-cell ceiling on names or types.
      const columns = await readBudgetedRows(conn,
        `SELECT column_name AS name, column_type AS type FROM (${probePrefix.slice(0, -1)}${sub})`, budget, new Set(["name", "type"]), false, bounds.interrupted,
      ) as { name: string; type: string }[];

      // Preview geometry as text, not raw bytes: WKT by default, GeoJSON
      // when asked — parsed below so the wire carries objects. The
      // engine's own type name: a geometry is GEOMETRY, or GEOMETRY with
      // its CRS in parentheses. GEOMETRY_TYPE is a different type — the
      // enum a geometry's kind is reported in, a text value the text
      // functions do not take — and the former prefix match wrapped it
      // into a binder error. Lists and fixed arrays also keep their own type.
      const geometryColumns = columns
        .filter((c) => /^GEOMETRY(?:\(.*\))?$/.test(c.type))
        .map((c) => c.name);
      const textOf = encoding === "geojson" ? "ST_AsGeoJSON" : "ST_AsText";
      const replace = geometryColumns.length
        ? ` REPLACE (${geometryColumns
            .map((g) => `${textOf}(${ident(g)}) AS ${ident(g)}`)
            .join(", ")})`
        : "";

      const counted = await conn.runAndReadAll(
        `SELECT count(*) AS n FROM ${sub}`,
      );
      const rowCount = Number(counted.getRowObjects()[0].n);

      budget.take(jsonBytes(rowCount) - 1);
      const preview = await readBudgetedRows(conn,
        `SELECT *${replace} FROM ${sub} LIMIT ${limits.previewRows}`, budget, new Set(geometryColumns), encoding === "geojson", bounds.interrupted);
      const runtimeMs = Date.now() - started;
      budget.take(String(runtimeMs).length - 1 + (rowCount > preview.length ? 0 : 1));
      return {
        columns,
        rowCount,
        preview,
        previewTruncated: rowCount > preview.length,
        runtimeMs,
      };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // Binder/runtime problems retain safe input diagnostics.
      // The bound's concerns — interruption, the memory budget — are the
      // boundary's to map, not ours.
      if (isOutOfMemory(error)) throw error;
      // Where the engine says the problem is, in the user's coordinates —
      // additional to the message, absent when it cannot be mapped.
      const position =
        error instanceof Error && submittedSql.startsWith(sql)
          ? enginePosition(error.message, probePrefix)
          : null;
      const atFault = !read && refusedForItsText(error, mountPlanOf(conn)?.unread);
      throw sqlError(error, { ...(position ? { position } : {}), ...(atFault ? QUERY_AT_FAULT : {}) });
    }
  }, { ...options, scope, again: true });
}
