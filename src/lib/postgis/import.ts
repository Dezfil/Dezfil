import { withTrustedMutation } from "@/lib/trusted-mutation";
import { isTrustedOperationRefusal } from "@/lib/trusted-operation";
import { admitAccountWork } from "@/lib/auth/account-deletion-admission";
import { registerAccountFile, removeAccountFile } from "@/lib/ingest/file-ownership";
import { resourceAbsent, requireOwnedResource } from "@/lib/auth/owned-resource";
import { requireFilingDestination } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dataDir } from "@/lib/config";
import { ApiError } from "@/lib/api/errors";
import { registerTable, type DataTable } from "@/lib/metadata/tables";
import { metadataDb } from "@/lib/metadata/db";
import { fileOwnedTable } from "@/lib/metadata/owned-tables";
import { importProjectId } from "@/lib/project-scope";
import {
  getConnection,
  connectionPassword,
  type PgConnection,
} from "@/lib/metadata/connections";
import { measureArtifact, type ArtifactMeta } from "@/lib/ingest/ingest";
import {
  withPg,
  fetchColumns,
  composeImportSelect,
  readConnectionHealth,
  type ConnectionHealth,
  type ConnectionTarget,
} from "./access";
import {
  isConnectionLevelFailure,
  recordConnectionFailure,
  recordConnectionHealth,
} from "./status";

/**
 * PostGIS snapshot import: one pass-through SELECT on the source,
 * materialized as a GeoParquet artifact — never live federation.
 */

function lit(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

function ident(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

export function requireTarget(scope: AccountScope, connectionId: string): {
  connection: PgConnection;
  target: ConnectionTarget;
} {
  requireOwnedResource(scope, "connection", connectionId);
  const connection = getConnection(scope, connectionId);
  const password = connectionPassword(scope, connectionId);
  if (!connection || password === null) {
    throw resourceAbsent();
  }
  return { connection, target: { ...connection, password } };
}

export interface PostgisRecipe {
  connectionId: string;
  schema: string;
  table: string;
  filter?: string;
  limit?: number;
}

export interface PostgisArtifactMeta extends ArtifactMeta {
  connectionHealth: ConnectionHealth;
}

/** What the database or the way to it says, and what that means to the person
 * who asked for the table. A lost connection goes before a time limit: its words
 * may speak of one. */
const CAUSES: [RegExp, string][] = [
  [/unknown \(0\) SRID/i, ": its geometry column names no coordinate system (SRID 0). Set it in the database, such as with UpdateGeometrySRID"],
  [/permission denied/i, ": the connection's user may not read it"],
  [/Cannot find SRID|proj_create|could not (?:form|parse) projection/i, ": its coordinate system is not one the database can turn to WGS 84"],
  [/password authentication|authentication failed|no pg_hba|too many (?:clients|connections)|connection slots|\b(?:role|database)\s+does not exist/i, ": the database did not let Dezfil in. Click Test now on the connection's page, and try again later if it has too many clients"],
  [/server closed the connection|terminating connection|no connection to the server|could not (?:connect|receive data|send data|translate)|connection (?:to server .{0,80})?(?:was |has been )?(?:closed|lost|refused|reset|timed out)|SSL (?:SYSCALL|connection|error)|broken pipe|the database system is/i, ": the connection to the database was lost. Try again, and check the connection if it happens again"],
  [/timeout|timed out/i, ": the database did not finish in time. Import fewer rows, with a filter or a row limit"],
];
/** What a log may say of any other cause: words the database always writes the
 * same way, and never what stands around them. */
const PLAIN = /syntax error|does not exist|invalid input syntax|must be type boolean|division by zero|out of range|out of memory|invalid memory alloc request size|no space left|invalid geometry|conflict with recovery/i;

/** Why a table did not come, for the person who asked for it. The database's
 * own words may quote any value, and the engine's are about this server: both
 * stay with the error for the server's use, and never in the answer or the log. */
export function importReadError(error: unknown, filtered: boolean): ApiError {
  const message = error instanceof Error ? error.message : "";
  // The engine repeats the statement, where a table or a filter may have any
  // words. The database's own stand in the line behind its mark.
  const said = ([...message.matchAll(/\b(?:ERROR|FATAL|PANIC):\s*([^\n]*)/g)].at(-1)?.[1] ?? message).replace(/"[^"\n]*"/g, "");
  const why = CAUSES.find(([words]) => words.test(said))?.[1];
  console.error(`[postgis] a table could not be read${why ?? `: ${PLAIN.exec(said)?.[0].toLowerCase() ?? "not a cause that is known here"}`}`);
  const refusal = new ApiError("malformed_file", `The table could not be read from PostGIS${why ?? (filtered ? ". Check the filter expression" : "")}.`, 422);
  refusal.cause = error;
  return refusal;
}

/** Produce and measure the artifact for a recipe — shared by first import
 * and refresh. Geometry columns arrive as WKB and are rebuilt as geometry
 * before the artifact is written. */
export async function buildPostgisArtifact(
  target: ConnectionTarget,
  recipe: PostgisRecipe,
  artifact: string,
  observeHealth?: (health: ConnectionHealth) => void,
): Promise<PostgisArtifactMeta> {
  await mkdir(path.dirname(artifact), { recursive: true });
  return withPg(target, async (conn, passthrough) => {
    const connectionHealth = await readConnectionHealth(conn, passthrough);
    observeHealth?.(connectionHealth);
    const columns = await fetchColumns(
      conn,
      passthrough,
      recipe.schema,
      recipe.table,
    );
    const select = composeImportSelect(
      recipe.schema,
      recipe.table,
      columns,
      recipe.filter,
      recipe.limit,
    );
    const geometryColumns = columns.filter(
      (c) => c.udt === "geometry" || c.udt === "geography",
    );
    const replace =
      geometryColumns.length > 0
        ? ` REPLACE (${geometryColumns
            .map((c) => `ST_GeomFromWKB(${ident(c.name)}) AS ${ident(c.name)}`)
            .join(", ")})`
        : "";
    try {
      await conn.run(
        `COPY (SELECT *${replace} FROM ${passthrough(select)}) TO ${lit(artifact)} (FORMAT PARQUET)`,
      );
    } catch (error) {
      if (isTrustedOperationRefusal(error)) throw error;
      throw importReadError(error, recipe.filter !== undefined);
    }
    return {
      ...(await measureArtifact(conn, artifact, geometryColumns[0]?.name ?? null)),
      connectionHealth,
    };
  });
}

export interface PostgisImportRequest {
  connectionId: unknown;
  schema: unknown;
  table: unknown;
  name?: unknown;
  filter?: unknown;
  limit?: unknown;
  /** The project the snapshot joins; optional. */
  projectId?: unknown;
}

export function resolvePostgisRequest(request: PostgisImportRequest): {
  recipe: PostgisRecipe;
  requestedName?: string;
} {
  if (typeof request.connectionId !== "string" || !request.connectionId) {
    throw new ApiError("invalid_request", "connectionId is required.", 400);
  }
  if (typeof request.schema !== "string" || !request.schema) {
    throw new ApiError("invalid_request", "schema is required.", 400);
  }
  if (typeof request.table !== "string" || !request.table) {
    throw new ApiError("invalid_request", "table is required.", 400);
  }
  if (request.name !== undefined && typeof request.name !== "string") {
    throw new ApiError("invalid_request", "The name must be a string.", 400);
  }
  if (request.filter !== undefined && typeof request.filter !== "string") {
    throw new ApiError("invalid_request", "The filter must be a string.", 400);
  }
  let limit: number | undefined;
  if (request.limit !== undefined) {
    limit = Number(request.limit);
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new ApiError(
        "invalid_request",
        "The row limit must be a positive integer.",
        400,
      );
    }
  }
  return {
    recipe: {
      connectionId: request.connectionId,
      schema: request.schema,
      table: request.table,
      ...(request.filter && request.filter.trim()
        ? { filter: request.filter.trim() }
        : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
    ...(request.name && request.name.trim()
      ? { requestedName: request.name.trim() }
      : {}),
  };
}

/** Import a PostGIS table as a snapshot. */
export async function importPostgis(
  scope: AccountScope,
  request: PostgisImportRequest,
  build: typeof buildPostgisArtifact = buildPostgisArtifact,
  signal?: AbortSignal,
): Promise<DataTable> {
  return withTrustedMutation({ kind: "import", name: "PostGIS import", signal }, async operation => {
    const deletionWork = admitAccountWork([requireAccountScope(scope)]);
    // The account's work is released after the operation's removals, the
    // last cleanup to run.
    operation.defer(() => deletionWork.release());
    requireAccountScope(scope);
    const projectId = importProjectId(request.projectId);
    if (projectId) requireFilingDestination(scope, projectId);
    const { recipe, requestedName } = resolvePostgisRequest(request);
    requireOwnedResource(scope, "connection", recipe.connectionId);
    const { connection, target } = requireTarget(scope, recipe.connectionId);

    const id = randomUUID();
    const relFile = path.join("tables", `${id}.parquet`);
    const artifact = path.join(dataDir(), relFile);
      registerAccountFile(scope.accountId, artifact);
    let meta: PostgisArtifactMeta;
    let observedHealth: ConnectionHealth | null = null;
    try {
      meta = await build(target, recipe, artifact, (health) => {
        observedHealth = health;
      });
    } catch (error) {
      operation.refuseIfFinal(error);
      await removeAccountFile(artifact, { force: true });
      requireOwnedResource(scope, "connection", recipe.connectionId);
      if (isConnectionLevelFailure(error)) {
        recordConnectionFailure(scope, recipe.connectionId, error);
      } else if (observedHealth) {
        recordConnectionHealth(scope, recipe.connectionId, observedHealth);
      }
      throw error;
    }
    try {
      recordConnectionHealth(scope, recipe.connectionId, meta.connectionHealth);
      const record: Omit<DataTable, "name"> = {
        id,
        sourceFilename: `${recipe.schema}.${recipe.table}`,
        format: "geoparquet",
        file: relFile,
        geometryColumn: meta.geometryColumn,
        geometryType: meta.geometryType,
        crsAssumed: false,
        headerSuspect: false,
        rowCount: meta.rowCount,
        createdAt: new Date().toISOString(),
        source: "postgis",
        sourceParams: {
          connectionId: recipe.connectionId,
          connectionName: connection.name,
          schema: recipe.schema,
          table: recipe.table,
          ...(recipe.filter ? { filter: recipe.filter } : {}),
          ...(recipe.limit !== undefined ? { limit: recipe.limit } : {}),
        },
        importedAt: new Date().toISOString(),
      };
      // Derive-and-register in one synchronous step; the project
      // membership commits with it.
      const db = metadataDb();

      const registered = db.transaction(() => {
        requireOwnedResource(scope, "connection", recipe.connectionId, db);
        operation.assertCanCommit();
        const table = registerTable(scope, record, requestedName ?? recipe.table, db);
        if (projectId) fileOwnedTable(scope, table.id, projectId, db);
        return table;
      })();
      operation.markCommitted();
      return registered;
    } catch (error) {
      operation.refuseIfFinal(error);
      await removeAccountFile(artifact, { force: true });
      throw error;
    }
  });
}
