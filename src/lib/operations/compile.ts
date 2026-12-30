import { bindingKey } from "./input-ref";
import type { PreparationContext, PreparedPublication } from "./preparation";
export type { PreparationContext, PreparedPublication } from "./preparation";
import type { AccountScope } from "@/lib/auth/scope";
import { compileSpatialJoin, compileBuffer, compileMeasureColumns } from "./compile-spatial";
import type { DatasetScope } from "@/lib/query/access";
import { ApiError } from "@/lib/api/errors";
import type { DataTable } from "@/lib/metadata/tables";
import type { DryRun } from "./materialize";
import { shapeWork } from "./assumed-crs";
import { findOperation } from "./catalog";
import { compileGeocode } from "./compile-geocode";
import { compileIsochrone } from "./compile-isochrone";
import { compileStatisticsVerb } from "./compile-statistics";
import {
  assumedCrsOf,
  columnsOf,
  crsFor,
  fields,
  inputTable,
  metres,
  required,
  str,
} from "./compile-support";
import { centroidSql, convexHullSql, simplifySql } from "./shape-verbs";
import { clipSql, differenceSql, unionSql } from "./overlay-verbs";
import {
  COMPARISONS,
  SUMMARY_AGGREGATES,
  dissolveSql,
  filterRowsSql,
  groupSummarizeSql,
  joinByKeySql,
  requireColumn,
  type Comparison,
  type SummaryAggregate,
} from "./table-verbs";
import {
  LOCATION_RELATIONS,
  filterByLocationSql,
  nearestJoinSql,
  type LocationRelation,
} from "./proximity-verbs";
import type { OperationDef } from "./catalog";
import { geometryClassOf } from "./geometry-class";
import { formsOf } from "./parameter-words";
import {
  type ColumnType,
} from "./spatial-join";

/**
 * Compiling a verb to the SQL that runs.
 *
 * Until this module the run path took a SQL string and an output name and
 * called that "an operation's parameters". That works for exactly one verb.
 * A spatial join's parameters are two named inputs, a predicate and a **list of
 * carried fields** — none of which survives a reduction to a string — so the
 * shape the catalog now declares needs somewhere that reads it.
 *
 * **Compilation happens at admission, before a job exists.** Everything it can
 * refuse — an unknown input, a missing geometry, an aggregate a column cannot
 * take, a carried name colliding with a left field — is knowable from the
 * registry and two schema round trips, and draws its line there: what is
 * cheaply and certainly wrong is refused immediately and mints no job.
 *
 * **What the caller sent is not what this returns.** The generated SQL is what
 * runs; the caller's own parameters are recorded verbatim on the job, so a
 * verb's non-scalar parameters survive the round trip rather than being read
 * back as the reduction that happened to be executable.
 */



export interface CompiledRun {
  /** The read-only SELECT that will be materialized. Empty for a run whose
   * statement does not exist until its preparation has run. */
  sql: string;
  /** The name the output is registered under. */
  name: string;
  /**
   * Where this run measured, when it measured anything.
   *
   * Recorded in the output's provenance: a buffer whose provenance does not
   * name its measurement CRS is not reproducible, because the same operation
   * with the same parameters can produce a different geometry under a later
   * strategy and nothing in the record would explain the difference.
   */
  measurement?: MeasurementRecord;
  /**
   * The input generations this SQL was built for, when the build depended on
   * them. Checked again before the run does any work.
   */
  bindings?: Record<string, string>;
  /**
   * Work the lane must do before this run has a statement.
   *
   * The one generic idea this phase's provider verb needed: an operation may
   * have work to do *before* its SQL runs. Nothing about materialization,
   * lineage, staleness or cascade is special-cased for a provider — what comes
   * back is a statement, and it is published like any other.
   */
  prepare?: (context: PreparationContext) => Promise<PreparedPublication>;
  /**
   * What a dry run answers when the verb can say without running anything.
   *
   * Doctrine E7's rule, and the only way a *provider* verb can answer at all: a
   * dry run must touch no provider, so its row count comes from the promise
   * that one row goes out for every row in, and its class from the catalog's
   * declaration. The one case where the registered dataset differs is a run
   * where nothing matched — a point column with no rows to classify — which is
   * the declaration being kept rather than broken.
   */
  preview?: DryRun;
  /**
   * Inputs whose WGS84 was assumed, for a run that works on their shapes.
   * The assumed-CRS warning is not a measurement warning — it is about
   * whether the coordinates are trusted, and the isochrone hands them to
   * a router that will start somewhere else entirely if the guess was
   * wrong. Said to the caller only: what an output records of it is its
   * measurement's, or the verb's own.
   */
  assumedCrs: string[];
}

/** A verb's own part of a run. */
export type CompiledVerb = Omit<CompiledRun, "assumedCrs">;

export interface MeasurementRecord {
  /** The CRS each kind of measurement happened in. */
  crs: Record<string, string>;
  /** True when a global equal-area projection stood in for a local one. */
  fallback: boolean;
  /** Inputs whose WGS84 was assumed rather than declared. */
  assumedCrs: string[];
}

export interface CompileOptions {
  /** A dry run writes nothing, so it needs no output name. Defaults to true. */
  requireName?: boolean;
  /** Where the inputs are read: a workflow step's evaluation context. A
   * standalone run reads in the caller's own space. */
  evaluation?: DatasetScope;
  /** False checks the definition without reading a row: everything the
   * registry and the columns can refuse is refused, and what only the data
   * can say is left to the run. The statement is then not one to run.
   * Defaults to true. */
  rows?: boolean;
}

/** A positive number of ground metres, or the refusal the catalog promises. */
export async function compileOperation(
  scope: AccountScope,
  operationId: string,
  parameters: Record<string, unknown>,
  options: CompileOptions = {},
): Promise<CompiledRun> {
  const operation = findOperation(operationId);
  const params = parameters ?? {};
  const reads = options.evaluation ?? scope;
  const verb = await compileVerb(scope, operation, params, reads, options);
  // Asked of every verb here, so that none can forget to say it.
  const shapes = shapeWork(operation.id, params) === "neither" ? [] : operation.inputs.filter(({ name }) => str(params, name));
  return { ...verb, assumedCrs: assumedCrsOf(shapes.map(({ name }) => inputTable(reads, str(params, name), name))) };
}

async function compileVerb(
  scope: AccountScope,
  operation: OperationDef,
  params: Record<string, unknown>,
  reads: DatasetScope,
  options: CompileOptions,
): Promise<CompiledVerb> {
  // A dry run produces no dataset, so demanding a name for it would refuse the
  // question "what would this give me?" for want of an answer it never uses.
  const requireName = options.requireName !== false;
  const rows = options.rows !== false;

  switch (operation.id) {
    case "sql_step": {
      const sql = str(params, "sql");
      const name = str(params, "name");
      if (!sql) required(operation.label, "sql");
      if (requireName && !name) required(operation.label, "name");
      return { sql, name };
    }
    case "spatial_join":
      return compileSpatialJoin(reads, params, operation.label, requireName);
    case "buffer":
      return compileBuffer(reads, params, operation.label, requireName, rows);
    case "measure_columns":
      return compileMeasureColumns(reads, params, operation.label, requireName, rows);
    case "centroid":
    case "convex_hull":
    case "simplify":
    case "dissolve":
    case "group_summarize":
    case "filter_rows":
    case "join_by_key":
    case "clip":
    case "difference":
    case "union":
    case "nearest_join":
    case "filter_by_location":
      return compileCatalogVerb(reads, operation, params, requireName, rows);
    case "h3_cell":
    case "hotspot":
    case "cluster_by_distance":
      return compileStatisticsVerb(reads, operation, params, requireName, rows);
    case "geocode_addresses":
      return compileGeocode(scope, operation, params, requireName, reads);
    case "isochrone":
      return compileIsochrone(scope, operation, params, requireName, reads);
    default:
      throw new ApiError(
        "invalid_request",
        `The ${operation.label} cannot be run yet.`,
        400,
      );
  }
}

/**
 * The verbs added, compiled on the proven mold.
 *
 * **One place, twelve verbs, and no verb resolves its own projection.** Each
 * one reads its inputs from the registry, refuses what it can know is wrong
 * before a job exists, and hands a generator the tables and — where it
 * measures — the CRS this module resolved. That is what makes the sweep
 * possible: a transform outside the shared strategy is a grep rather than a
 * judgement.
 */
async function compileCatalogVerb(
  scope: DatasetScope,
  operation: OperationDef,
  params: Record<string, unknown>,
  requireName: boolean,
  rows: boolean,
): Promise<CompiledVerb> {
  const label = operation.label;
  const name = str(params, "name");
  if (requireName && !name) required(label, "name");

  /**
   * The table a declared input names — refused where it is absent, **and where
   * its geometry is not what the input accepts**.
   *
   * The picker filters what it offers, but an API caller is not the picker: a
   * point table sent to Simplify's input, or a point mask to a clip, either
   * succeeded outside the advertised contract or failed after a job existed.
   * The class is checked here, at admission, where the refusal is coded.
   */
  const inputFor = (key: string): DataTable => {
    const named = str(params, key);
    if (!named) required(label, key);
    const table = inputTable(scope, named, key);
    const declared = operation.inputs.find((input) => input.name === key);
    if (declared && !declared.accepts.includes("any")) {
      const held = geometryClassOf(table);
      if (!table.geometryColumn) {
        throw new ApiError(
          "invalid_request",
          `"${table.name}" has no geometry, so it cannot be the ${declared.label.toLowerCase()} of ${label}. This input takes ${declared.accepts.join(", ")}.`,
          400,
        );
      }
      if (held !== null && !declared.accepts.includes(held)) {
        throw new ApiError(
          "invalid_request",
          `"${table.name}" holds ${held} geometry, and the ${declared.label.toLowerCase()} of ${label} takes ${declared.accepts.join(", ")}.`,
          400,
        );
      }
    }
    return table;
  };

  const bindings = (...tables: DataTable[]): Record<string, string> =>
    Object.fromEntries(tables.map((t) => [bindingKey(t), t.file]));

  switch (operation.id) {
    case "centroid": {
      const table = inputFor("input");
      return { sql: centroidSql(table), name, bindings: bindings(table) };
    }
    case "convex_hull": {
      const table = inputFor("input");
      const groupBy = await fields(scope, table, params.group_by, "grouping column");
      return {
        sql: convexHullSql(table, groupBy),
        name,
        bindings: bindings(table),
      };
    }
    case "simplify": {
      const table = inputFor("input");
      const tolerance = metres(params, "tolerance", label, true)!;
      const crs = await crsFor(scope, [table], "simplify", rows);
      return {
        sql: simplifySql(table, tolerance, crs),
        name,
        measurement: {
          crs: { distance: crs.crs },
          fallback: !crs.local,
          assumedCrs: assumedCrsOf([table]),
        },
        bindings: bindings(table),
      };
    }
    case "dissolve": {
      const table = inputFor("input");
      const groupBy = await fields(scope, table, params.group_by, "grouping column");
      const geometry = table.geometryColumn;
      if (!geometry) {
        throw new ApiError(
          "invalid_request",
          `"${table.name}" has no geometry column, so there is nothing to ` +
            `dissolve.`,
          400,
        );
      }
      return {
        sql: dissolveSql(table, geometry, groupBy),
        name,
        bindings: bindings(table),
      };
    }
    case "group_summarize": {
      const table = inputFor("input");
      const groupBy = await fields(scope, table, params.group_by, "grouping column", {
        allowGeometry: false,
      });
      const aggregates = await parseAggregates(table, params.aggregates, await columnsOf(scope, table));
      return {
        sql: groupSummarizeSql(table, groupBy, aggregates),
        name,
        bindings: bindings(table),
      };
    }
    case "filter_rows": {
      const table = inputFor("input");
      const [field] = await fields(scope, table, str(params, "field"), "filter column");
      if (!field) required(label, "field");
      const comparison = (str(params, "comparison") || "equals") as Comparison;
      if (!COMPARISONS.includes(comparison)) {
        throw new ApiError(
          "invalid_request",
          `"${comparison}" is not a comparison this operation offers.`,
          400,
        );
      }
      const raw = params.value;
      const value =
        typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
          ? raw
          : null;
      return {
        sql: filterRowsSql(table, field, comparison, value),
        name,
        bindings: bindings(table),
      };
    }
    case "join_by_key": {
      const left = inputFor("left");
      const right = inputFor("right");
      const matched = async (table: DataTable, key: "left_key" | "right_key") => {
        // Asked before the columns are read: no table has a column with no name.
        if (!str(params, key)) required(label, key, formsOf(operation.id, key)?.choose);
        return (await fields(scope, table, str(params, key), "column to match"))[0];
      };
      const leftKey = await matched(left, "left_key");
      const rightKey = await matched(right, "right_key");
      const carry = await fields(scope, right, params.carry, "column to bring over");
      await refuseCarryCollisions(scope, left, carry, ["join_match_count"]);
      return {
        sql: joinByKeySql(left, right, leftKey, rightKey, carry),
        name,
        bindings: bindings(left, right),
      };
    }
    case "clip": {
      const input = inputFor("input");
      const clip = inputFor("clip");
      return { sql: clipSql(input, clip), name, bindings: bindings(input, clip) };
    }
    case "difference": {
      const input = inputFor("input");
      const erase = inputFor("erase");
      return {
        sql: differenceSql(input, erase),
        name,
        bindings: bindings(input, erase),
      };
    }
    case "union": {
      const left = inputFor("left");
      const right = inputFor("right");
      return { sql: unionSql(left, right), name, bindings: bindings(left, right) };
    }
    case "nearest_join": {
      const left = inputFor("left");
      const right = inputFor("right");
      const carry = await fields(scope, right, params.carry, "column to bring over");
      // **A collision is refused, not silently renamed.** A left table with
      // its own `name` column and a carried `name` produced two columns of
      // that name, and the engine handed back the carried one as `name_1` —
      // a value under a name nobody asked for. `nearest_distance_m` is
      // reserved for the same reason.
      await refuseCarryCollisions(scope, left, carry, ["nearest_distance_m"]);
      const maxDistance = metres(params, "max_distance", label, false);
      // Both inputs: the nearest feature may lie outside the left's own zone.
      const crs = await crsFor(scope, [left, right], "a nearest join", rows);
      return {
        sql: nearestJoinSql(left, right, carry, crs, maxDistance),
        name,
        measurement: {
          crs: { distance: crs.crs },
          fallback: !crs.local,
          assumedCrs: assumedCrsOf([left, right]),
        },
        bindings: bindings(left, right),
      };
    }
    case "filter_by_location": {
      const input = inputFor("input");
      const mask = inputFor("mask");
      const relation = (str(params, "relation") || "intersects") as LocationRelation;
      if (!LOCATION_RELATIONS.includes(relation)) {
        throw new ApiError(
          "invalid_request",
          `"${relation}" is not a relationship this operation offers.`,
          400,
        );
      }
      const needsDistance = relation === "within_distance";
      const distance = metres(params, "distance", label, needsDistance);
      // Only a distance-bearing relationship measures, so only it resolves a
      // projection — and only it can be refused for spanning too much earth.
      const crs = needsDistance
        ? await crsFor(scope, [input, mask], "a location filter", rows)
        : { crs: "", local: true };
      return {
        sql: filterByLocationSql(
          input,
          mask,
          relation,
          crs,
          distance,
          params.negate === true,
        ),
        name,
        ...(needsDistance
          ? {
              measurement: {
                crs: { distance: crs.crs },
                fallback: !crs.local,
                assumedCrs: assumedCrsOf([input, mask]),
              },
            }
          : {}),
        bindings: bindings(input, mask),
      };
    }
    default:
      throw new ApiError(
        "invalid_request",
        `The ${label} cannot be run yet.`,
        400,
      );
  }
}

/** The aggregate list a summary takes, refused entry by entry. */
async function parseAggregates(
  table: DataTable,
  value: unknown,
  columnTypes: ColumnType[],
): Promise<{ aggregate: SummaryAggregate; field?: string }[]> {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ApiError(
      "invalid_request",
      `"aggregates" must be a non-empty list of what to compute per group.`,
      400,
    );
  }
  const columns = columnTypes.map((c) => c.name);
  const numeric = new Set(
    columnTypes
      .filter((c) => /INT|DECIMAL|DOUBLE|FLOAT|REAL|HUGEINT|NUMERIC/i.test(c.type))
      .map((c) => c.name.toLowerCase()),
  );
  return value.map((entry) => {
    if (typeof entry !== "object" || entry === null) {
      throw new ApiError(
        "invalid_request",
        `Each aggregate must name an aggregate and, except for count, a column.`,
        400,
      );
    }
    const { aggregate, field } = entry as Record<string, unknown>;
    if (
      typeof aggregate !== "string" ||
      !SUMMARY_AGGREGATES.includes(aggregate as SummaryAggregate)
    ) {
      throw new ApiError(
        "invalid_request",
        `"${String(aggregate)}" is not an aggregate this operation offers.`,
        400,
      );
    }
    if (aggregate === "count") return { aggregate: aggregate as SummaryAggregate };
    if (typeof field !== "string") {
      throw new ApiError(
        "invalid_request",
        `The "${aggregate}" aggregate needs the column it works on.`,
        400,
      );
    }
    const column = requireColumn(table, columns, field, "aggregate column");
    // **Refused here, not by the binder.** `sum` over a VARCHAR compiles, mints
    // a job and fails inside the engine — which is the user finding out from a
    // failed run what admission could have told them.
    if (
      (aggregate === "sum" || aggregate === "mean") &&
      !numeric.has(column.toLowerCase())
    ) {
      throw new ApiError(
        "invalid_request",
        `"${column}" is not a numeric column, so it cannot be ${
          aggregate === "sum" ? "summed" : "averaged"
        }. Use count, min or max instead.`,
        400,
      );
    }
    return { aggregate: aggregate as SummaryAggregate, field: column };
  });
}

/**
 * A column brought over may not collide with one the left input has, nor
 * with a column the verb itself writes.
 *
 * **Refused rather than renamed.** Two columns of one name in a `SELECT` come
 * back as `name` and `name_1`, and which is which is the engine's business —
 * so the value a user asked for arrives under a name they did not choose, in a
 * dataset that will be read months later. Found at the cross-model review.
 */
async function refuseCarryCollisions(
  scope: DatasetScope,
  left: DataTable,
  carry: string[],
  reserved: string[],
): Promise<void> {
  if (carry.length === 0) return;
  const existing = new Set(
    (await columnsOf(scope, left)).map((column) => column.name.toLowerCase()),
  );
  for (const name of reserved) existing.add(name.toLowerCase());
  const collides = carry.filter((column) => existing.has(column.toLowerCase()));
  if (collides.length > 0) {
    throw new ApiError(
      "invalid_request",
      `"${collides[0]}" is already a column of "${left.name}", so bringing it ` +
        `over would produce two columns of that name. Rename it on the way ` +
        `in, or leave it out.`,
      400,
    );
  }
}
