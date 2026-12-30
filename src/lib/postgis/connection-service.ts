import { withTrustedMutation } from "@/lib/trusted-mutation";
import { randomUUID } from "node:crypto";
import { ApiError } from "@/lib/api/errors";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { requireRule } from "@/lib/auth/instance-rules";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { requireOwnedResource, resourceAbsent } from "@/lib/auth/owned-resource";
import { metadataDb } from "@/lib/metadata/db";
import { connectionNameTaken, connectionPassword, getConnection, insertConnection, renameConnection, updateConnection, deleteConnection, type PgConnection } from "@/lib/metadata/connections";
import { listPostgisSnapshots } from "@/lib/metadata/tables";
import { reachedTableProjectIds } from "@/lib/metadata/owned-tables";
import { testConnection, browseRemoteTables, type ConnectionHealth } from "./access";
import { certificateHelp } from "./certificate-failure";
import { ConnectionInputError, connectionEndpointsEqual, connectionLeftOut, connectivityDiffers, resolveCreateConnectionInput, resolveUpdateConnectionInput, type ConnectionEndpoint } from "./connection-input";
import { requireTarget } from "./import";
import { recordConnectionFailure, recordConnectionHealth } from "./status";

function resolveInput<T>(resolve: () => T): T {
  try { return resolve(); } catch (error) {
    if (error instanceof ConnectionInputError) throw new ApiError("invalid_request", error.message, 400);
    throw error;
  }
}
function jsonBody(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ApiError("invalid_request", "Expected a JSON body.", 400);
  return input as Record<string, unknown>;
}
export function requireConnection(scope: AccountScope, id: string) {
  const connection = getConnection(scope, id);
  if (!connection) throw resourceAbsent();
  return connection;
}
/** A stored connection is the answer. Recording its health and reading it
 * back are bookkeeping after the write: a failure there is logged once and
 * leaves the answer what was written, since an error for a stored connection
 * would have a client retry a create that already happened. */
function answerStored(scope: AccountScope, written: PgConnection, health: ConnectionHealth): PgConnection {
  try { recordConnectionHealth(scope, written.id, health); }
  catch (error) { console.warn("A stored PostGIS connection's health could not be recorded", error); }
  try { return requireConnection(scope, written.id); }
  catch (error) { console.warn("A stored PostGIS connection could not be read back", error); return written; }
}
/** Stands in for a saved password that the instance's key cannot read, as
 * after a restore with another key: an edit has to begin for a new one to be
 * typed. No typed password equals it, and none is sent or stored. */
const UNREADABLE = randomUUID();
function savedPassword(scope: AccountScope, id: string, db = metadataDb()): string {
  try { return connectionPassword(scope, id, db) ?? UNREADABLE; }
  catch { return UNREADABLE; }
}
const CHANGED_MEANWHILE = "The connection was changed while this change was being tested; nothing was saved. Reload it before trying again.";
/** The answer to a stored request says what its connection string asked for
 * and did not get as asked. */
type StoredConnection = PgConnection & { leftOut?: string[] };
const answering = (connection: PgConnection, leftOut: string[]): StoredConnection =>
  leftOut.length ? { ...connection, leftOut } : connection;
async function testRequested(target: Parameters<typeof testConnection>[0], leftOut: string[]): Promise<ConnectionHealth> {
  try { return await testConnection(target); }
  catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const help = certificateHelp(error.message, leftOut);
    throw help === error.message ? error : new ApiError(error.code, help, error.status);
  }
}
/** Pointing a connection at another host, port or database reaches a new
 * source, as adding one does; its name, user, password and encryption do not. */
function pointsElsewhere(stored: ConnectionEndpoint & { database: string }, next: ConnectionEndpoint & { database: string }): boolean {
  return !connectionEndpointsEqual(stored, next) || stored.database !== next.database;
}
/** A person's connections have different names. Asked before the test, which
 * can take a while and signs in to the database, and again inside the write:
 * another window may have taken the name in between. */
function requireFreeName(scope: AccountScope, name: string, id: string | null, db = metadataDb()): void {
  if (connectionNameTaken(scope, name, id, db)) {
    throw new ApiError("name_taken", `You already have a connection named “${name}”. Choose another name.`, 409);
  }
}
/** Who may add connections is refused before the test reaches the typed
 * source, and decided again inside the write, so a rule saved while the test
 * ran is the one that holds. */
export async function createConnection(scope: AccountScope, input: unknown, signal?: AbortSignal): Promise<StoredConnection> {
  return withTrustedMutation({ kind: "interactive-read", name: "PostGIS connection", signal }, async operation => {
    requireAccountScope(scope);
    requireRule(scope.accountId, "connections.create");
    const body = jsonBody(input);
    const values = resolveInput(() => resolveCreateConnectionInput(body));
    const leftOut = connectionLeftOut(body);
    const candidate = { id: randomUUID(), ...values };
    requireFreeName(scope, candidate.name, null);
    const health = await testRequested(candidate, leftOut);
    const db = metadataDb();
    const connection = db.transaction(() => {
      requireRule(scope.accountId, "connections.create", db);
      requireFreeName(scope, candidate.name, null, db);
      operation.assertCanCommit();
      return insertConnection(scope, candidate, db);
    }).immediate();
    operation.markCommitted();
    return answering(answerStored(scope, connection, health), leftOut);
  });
}
export async function editConnection(scope: AccountScope, id: string, input: unknown, signal?: AbortSignal): Promise<StoredConnection> {
  return withTrustedMutation({ kind: "interactive-read", name: "PostGIS connection", signal }, async operation => {
    const current = requireConnection(scope, id);
    const body = jsonBody(input);
    const before = { ...current, password: savedPassword(scope, id) };
    const { values, connectivityChanged, passwordReentryRequired } = resolveInput(() => resolveUpdateConnectionInput(body, before));
    const leftOut = connectionLeftOut(body);
    if (pointsElsewhere(current, values)) requireRule(scope.accountId, "connections.create");
    if (passwordReentryRequired) throw new ApiError("connection_password_required", ERROR_CATALOGUE.connection_password_required, 400);
    if (values.name !== current.name) requireFreeName(scope, values.name, id);
    if (!connectivityChanged) {
      if (values.name !== current.name) {
        const db = metadataDb();
        db.transaction(() => { requireFreeName(scope, values.name, id, db); renameConnection(scope, id, values.name, db); }).immediate();
      }
      return answering(requireConnection(scope, id), leftOut);
    }
    if (values.password === UNREADABLE) throw new ApiError("connection_password_required", "The instance's encryption key cannot read the saved password. Enter the password again.", 400);
    const health = await testRequested(values, leftOut);
    const db = metadataDb();
    const written = db.transaction(() => {
      const stored = getConnection(scope, id, db);
      if (!stored) throw resourceAbsent();
      // What this request leaves out was tested as it was saved before. After
      // a newer change it would put that back, its protection too.
      if (connectivityDiffers(before, { ...stored, password: savedPassword(scope, id, db) })) throw new ApiError("input_changed", CHANGED_MEANWHILE, 409);
      if (pointsElsewhere(stored, values)) requireRule(scope.accountId, "connections.create", db);
      const name = "name" in body ? values.name : stored.name;
      requireFreeName(scope, name, id, db);
      operation.assertCanCommit();
      const updated = updateConnection(scope, id, { ...values, name }, db);
      if (!updated) throw resourceAbsent();
      return updated;
    }).immediate();
    operation.markCommitted();
    return answering(answerStored(scope, written, health), leftOut);
  });
}
export function removeConnection(scope: AccountScope, id: string): void {
  if (!deleteConnection(scope, id)) throw resourceAbsent();
}
export async function testSavedConnection(scope: AccountScope, id: string, signal?: AbortSignal) {
  return withTrustedMutation({ kind: "interactive-read", name: "PostGIS connection", signal }, async operation => {
    const { target } = requireTarget(scope, id);
    try {
      const health = await testConnection(target);
      operation.assertCanCommit();
      recordConnectionHealth(scope, id, health);
      return requireConnection(scope, id);
    } catch (error) {
      recordConnectionFailure(scope, id, error);
      throw error;
    }
  });
}
export async function browseConnection(scope: AccountScope, id: string, signal?: AbortSignal) {
  return withTrustedMutation({ kind: "interactive-read", name: "PostGIS connection", signal }, async operation => {
    const { target } = requireTarget(scope, id);
    const { tables } = await browseRemoteTables(target);
    requireOwnedResource(scope, "connection", id);
    operation.assertCanCommit();
    return { tables };
  });
}
export function connectionSnapshots(scope: AccountScope, id: string) {
  requireOwnedResource(scope, "connection", id);
  const memberships = reachedTableProjectIds(scope);
  return { snapshots: listPostgisSnapshots(scope, id).map(t => ({ ...t, projectIds: memberships.get(t.id) ?? [] })) };
}
