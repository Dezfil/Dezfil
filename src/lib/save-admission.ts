import type { AccountScope } from "@/lib/auth/scope";
import { reachableDatasetIds, requirePermitted, requireReachable } from "@/lib/auth/reach";
import { ApiError } from "@/lib/api/errors";
import { getMap, listLayers } from "@/lib/metadata/maps";
import { listSteps } from "@/lib/metadata/owned-recipes";
import { findOperation } from "@/lib/operations/catalog";
import { boundedEvaluation, isBoundedOutcome } from "@/lib/query/bounded";
import { reachableDatasets, resolveParameter, resolveReference, resolveSql, unavailableDataset, unsharedDataset, type Namespace, type Resolution } from "@/lib/query/bindings";
import { qualifiedNameParts } from "@/lib/query/qualified-name";
import { mapEvaluation, workflowEvaluation, type EvaluationContext } from "@/lib/query/context";
import { bindsAsRelation } from "@/lib/query/named-sql";
import { settledNames } from "@/lib/query/settled-names";
import { bindingNamespace, namespaceFor } from "@/lib/query/namespace";

/**
 * SQL and dataset parameters saved into someone else's map or workflow.
 *
 * When the acting account is not the resource's owner (an editor, or the
 * project's owner acting as one), every dataset the SQL or the parameter
 * names must resolve, through the identity resolver, in the resource's SQL
 * home within the actor's own reach at that moment; otherwise the save is
 * refused naming the reference as written, and nothing is written. So nobody
 * lodges in another person's map or workflow a reference they could not
 * evaluate themselves, for the owner's renders, runs or publication to
 * evaluate on their behalf. A workflow's declared outputs are exempt: they
 * may not exist yet, and the ordering rules decide whether a step may read
 * them. The engine's own relations name no dataset and pass. SQL whose
 * references cannot be read is refused with the reason the engine gives,
 * since nothing could then say what it names; so is SQL that computes a
 * dataset's name from something that changes, since what it names now says
 * nothing of later.
 *
 * The owner's own saves are not checked here: they keep their behavior. A
 * step may name a dataset that is not there yet, and a refusal would tell an
 * owner which names exist. What they name is checked where it could be read
 * for them: a run by anyone else reads what the owner reaches too
 * (namespace.ts), and a map or workflow that changes hands is admitted below.
 */

/** One dataset an admitted save binds, with the reference that named it. */
interface Bound { id: string; written: string }

/** What an admission bound, rechecked when the save commits. */
export interface SavedAdmission { readonly bound: readonly Bound[] }

const MOVING_NAME = "This SQL computes a dataset's name from something that changes, such as the time. " +
  "In someone else's map or workflow, write the name out.";

const NOTHING: SavedAdmission = Object.freeze({ bound: [] });

/** Whether the acting account saves into this map or workflow as its owner,
 * whose saves are not checked. */
export function savesAsOwner(scope: AccountScope, kind: "map" | "layer" | "workflow" | "step", id: string): boolean {
  return requireReachable(scope, kind, id).relation === "owner";
}

function refusalOf(evaluation: EvaluationContext, namespace: Namespace, resolution: Resolution, parts: readonly string[], written: string): Error | null {
  if (resolution.status !== "unbound") return null;
  return namespace.shared && reachedAlone(evaluation, namespace, parts) ? unsharedDataset(written) : unavailableDataset(written);
}

/** Whether a name someone else's workflow does not bind is a dataset the
 * caller reaches: the workflow's owner does not. */
function reachedAlone(evaluation: EvaluationContext, namespace: Namespace, parts: readonly string[]): boolean {
  const datasets = reachableDatasets(reachableDatasetIds(evaluation.authority as AccountScope));
  return resolveReference({ ...namespace, datasets }, parts).status === "bound";
}

/** Admit SQL saved into a map or workflow in its evaluation context: its
 * home, the actor's reach and, for a workflow, its declared outputs. */
export async function admitSavedSql(evaluation: EvaluationContext, sql: string, signal?: AbortSignal): Promise<SavedAdmission> {
  return boundedEvaluation(async (conn) => {
    const namespace = bindingNamespace(conn, evaluation);
    const { reads } = await resolveSql(conn, sql, namespace);
    const bound: Bound[] = [];
    for (const read of reads) {
      const { resolution } = read;
      if (resolution.status === "bound") {
        if (!resolution.output) bound.push({ id: resolution.dataset.id, written: read.written });
        continue;
      }
      if (resolution.status !== "unbound") continue;
      // A plain name the namespace does not hold may still be one of the
      // engine's own relations, which names no dataset.
      if (!resolution.external && await bindsAsRelation(conn, read.reference.parts)) continue;
      throw refusalOf(evaluation, namespace, resolution, read.reference.parts, read.written)!;
    }
    if (!await settledNames(conn, sql)) throw new ApiError("sql_rejected", MOVING_NAME, 400);
    return { bound };
  }, { scope: evaluation, signal, again: true });
}

/** Admit a stored dataset parameter, a plain or qualified dataset name. */
export function admitSavedParameter(evaluation: EvaluationContext, value: string): SavedAdmission {
  const namespace = namespaceFor(evaluation);
  const { parts, resolution } = resolveParameter(namespace, value);
  const refusal = refusalOf(evaluation, namespace, resolution, parts, value);
  if (refusal) throw refusal;
  return resolution.status === "bound" && !resolution.output
    ? { bound: [{ id: resolution.dataset.id, written: value }] } : NOTHING;
}

/** SQL saved into a map by someone other than its owner. */
export async function admitMapSql(scope: AccountScope, mapId: string, sql: string, signal?: AbortSignal): Promise<SavedAdmission> {
  if (savesAsOwner(scope, "map", mapId)) return NOTHING;
  return admitSavedSql(mapEvaluation(scope, mapId) as EvaluationContext, sql, signal);
}

/** A workflow step's definition saved by someone other than the workflow's
 * owner: the datasets its declared inputs name and the SQL it carries. */
export async function admitStepDefinition(scope: AccountScope, recipeId: string, operationId: string,
  parameters: Record<string, unknown>, signal?: AbortSignal): Promise<SavedAdmission> {
  if (savesAsOwner(scope, "workflow", recipeId)) return NOTHING;
  return admitDefinition(workflowEvaluation(scope, recipeId), operationId, parameters, signal);
}

/** Admit a step's definition in a workflow's evaluation context. */
async function admitDefinition(evaluation: EvaluationContext, operationId: string,
  parameters: Record<string, unknown>, signal?: AbortSignal): Promise<SavedAdmission> {
  const bound: Bound[] = [];
  for (const input of findOperation(operationId).inputs) {
    const value = parameters[input.name];
    if (typeof value === "string" && value !== "") bound.push(...admitSavedParameter(evaluation, value).bound);
  }
  if (typeof parameters.sql === "string" && parameters.sql.trim() !== "") {
    bound.push(...(await admitSavedSql(evaluation, parameters.sql, signal)).bound);
  }
  return { bound };
}

/**
 * What a workflow holds, admitted in its owner's reach before it becomes
 * someone else's to run: from then on its steps read in the new owner's
 * reach. A step's pending proposal is what its next run executes, so it is
 * read as well.
 */
export async function admitWorkflowHandover(scope: AccountScope, recipeId: string, signal?: AbortSignal): Promise<SavedAdmission> {
  requirePermitted(scope, "workflow", recipeId, "transfer");
  const evaluation = workflowEvaluation(scope, recipeId), bound: Bound[] = [];
  for (const step of listSteps(scope, recipeId)) {
    for (const definition of [step.parameters, step.proposedParameters]) {
      if (!definition) continue;
      bound.push(...(await heldBack(`Step ${step.ordinal + 1} keeps this workflow from changing hands.`, "Change or remove the step first.",
        () => admitDefinition(evaluation, step.operation, definition, signal))).bound);
    }
  }
  return { bound };
}

/** The same for a published map, whose link draws every layer in its new
 * owner's reach from then on. One that is not published draws for each
 * person what they reach themselves, and is handed over as it is. */
export async function admitMapHandover(scope: AccountScope, mapId: string, signal?: AbortSignal): Promise<SavedAdmission> {
  requirePermitted(scope, "map", mapId, "transfer");
  if (!getMap(mapId)?.publishToken) return NOTHING;
  const evaluation = mapEvaluation(scope, mapId) as EvaluationContext, bound: Bound[] = [];
  for (const layer of listLayers(mapId)) {
    bound.push(...(await heldBack(`The layer "${layer.name}" keeps this published map from changing hands.`,
      "Change or remove the layer, or unpublish the map first.", () => admitSavedSql(evaluation, layer.sql, signal))).bound);
  }
  return { bound };
}

/** An admission whose refusal says what it stopped and what helps. */
async function heldBack(what: string, remedy: string, admit: () => Promise<SavedAdmission>): Promise<SavedAdmission> {
  try { return await admit(); } catch (error) {
    if (error instanceof ApiError && (error.code === "sql_error" || error.code === "sql_rejected")) {
      throw new ApiError(error.code, `${what} ${error.message} ${remedy}`, error.status);
    }
    throw error;
  }
}

/** A workflow someone copies from another person: the copy is theirs and
 * runs in their reach, so a step that reads what they reach and the
 * workflow's owner does not is refused. A definition that is not finished,
 * or names what neither reads, is copied as it stands. */
export async function requireCopyable(scope: AccountScope, recipeId: string, steps: readonly { operation: string; parameters: Record<string, unknown> }[]): Promise<void> {
  if (savesAsOwner(scope, "workflow", recipeId)) return;
  const evaluation = workflowEvaluation(scope, recipeId), namespace = namespaceFor(evaluation);
  const refuseAlone = (parts: readonly string[], written: string) => {
    if (resolveReference(namespace, parts).status === "unbound" && reachedAlone(evaluation, namespace, parts)) throw unsharedDataset(written);
  };
  for (const step of steps) {
    for (const input of findOperation(step.operation).inputs) {
      const value = step.parameters[input.name];
      if (typeof value === "string" && value !== "") refuseAlone(qualifiedNameParts(value) ?? [value], value);
    }
    const { sql } = step.parameters;
    if (typeof sql !== "string" || sql.trim() === "") continue;
    const reads = await boundedEvaluation(async (conn) => {
      if (!await settledNames(conn, sql)) throw new ApiError("sql_rejected", MOVING_NAME, 400);
      try { return (await resolveSql(conn, sql, namespace)).reads; } catch (error) {
        if (isBoundedOutcome(error)) throw error;
        return [];
      }
    }, { scope: evaluation, again: true });
    for (const read of reads) refuseAlone(read.reference.parts, read.written);
  }
}

/** The commit's recheck, inside its transaction: every dataset the admission
 * bound must still be within the actor's reach, else the save is refused
 * naming it, and nothing is written. */
export function recheckSaved(scope: AccountScope, ...admissions: (SavedAdmission | undefined)[]): void {
  const pending = admissions.flatMap((admission) => admission?.bound ?? []);
  if (pending.length === 0) return;
  const reach = reachableDatasetIds(scope);
  const lost = pending.find((entry) => !reach.has(entry.id));
  if (lost) throw unavailableDataset(lost.written);
}
