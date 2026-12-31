import type { Database } from "better-sqlite3";
import { ApiError } from "@/lib/api/errors";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { reachableDatasetIds, requirePermitted } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { deriveTableName } from "@/lib/ingest/naming";
import { metadataDb } from "@/lib/metadata/db";
import { listSteps, recipeStanding, returnStep, type RecipeStep } from "@/lib/metadata/owned-recipes";
import { tableNamesOf } from "@/lib/metadata/owned-tables";
import { documentFacts } from "@/lib/metadata/document-facts";
import { removedStep, takeableOutputs, type RemovedOutput, type RemovedStep, type ReturnedOutput } from "@/lib/metadata/removed-steps";
import { requireDocumentRevision } from "@/lib/metadata/revisions";
import { findOperation } from "./catalog";
import { wordsOf } from "./copy-references";
import { registeredOutputName, siblingNames } from "./output-names";
import { nearestValidOrder, tolerantReadsByStep } from "./recipe-order";
import { currentDefinition, stepReads, type StepDefinition } from "./step-reads";

/**
 * Bringing a removed step back.
 *
 * **It is an addition that names a removal.** The step returns under a new
 * identity, so a run of the removed one that is still under way finds its
 * step gone and can never publish into this one.
 *
 * **Its settings are not asked about again.** They were the workflow's when
 * the step went, so taking them back lodges nothing new, also where they read
 * a dataset that the person who brings the step back does not reach, or one
 * that is gone. The step then says so, and a run still checks what the person
 * who starts it may read.
 *
 * **What it gives back is the server's own record**, checked against what is
 * there now: a person's result only while that table is still theirs, under
 * its name, and no other step's. Whether the step is up to date is not
 * remembered but derived, from what the result read and what its inputs hold
 * today.
 *
 * **Where the old name is no longer to be had, the step takes a free one and
 * has not run.** Something else holds the name, or giving it back would make
 * the steps read each other in a circle. No table changes and no other
 * step's settings are rewritten: the answer names the steps that still read
 * the old name, and what to do about them is the person's to say.
 */

export interface StepRestoration {
  /** The removed step's identity, which named the record. */
  removed: string;
  /** The name of the result the step declares now. */
  name: string | null;
  /** The name it had, when that was not to be had. */
  renamedFrom: string | null;
  /** The result the caller saw on the step: `back` with it, `deleted` since,
   * `lost` when its table is no longer this step's, or `none` to give back. */
  output: ReturnedOutput;
  /** The steps that still read the old name, when there is a new one. */
  readers: { id: string; operation: string; label: string; name: string | null }[];
  message: string;
}

/** The record of a removal, for the person who made it and for the workflow's
 * owner. What it holds is not in the workflow any more, so to everybody else,
 * also with the right to edit, it is not there: they may have come after. */
function recordFor(scope: AccountScope, recipeId: string, removedId: string, db: Database): RemovedStep | null {
  requirePermitted(scope, "workflow", recipeId, "edit", db);
  const me = requireAccountScope(scope, db), removed = removedStep(recipeId, removedId, db);
  return removed && (removed.removedBy === me || recipeStanding(recipeId, db)?.ownerId === me) ? removed : null;
}

const gone = () => new ApiError("removed_step_gone", ERROR_CATALOGUE.removed_step_gone, 404);

const declaredName = (parameters: Record<string, unknown> | null): string | null =>
  parameters && typeof parameters.name === "string" && parameters.name.trim() !== "" ? registeredOutputName(parameters.name) : null;

/** The order with the step at its former place, or the nearest in which every
 * step stands after what it reads; null when none does. */
function orderWith(step: RecipeStep, others: RecipeStep[], readsOf: Map<string, string[]>): string[] | null {
  return nearestValidOrder([...others.slice(0, step.ordinal), step, ...others.slice(step.ordinal)], readsOf)?.map((s) => s.id) ?? null;
}

/** What the caller saw of the step's result: their own, else the workflow
 * owner's while they reach it. */
function outputSeen(scope: AccountScope, ownerId: string | null, removed: RemovedStep, back: readonly RemovedOutput[], db: Database): ReturnedOutput {
  const me = requireAccountScope(scope, db);
  const own = removed.outputs.find((output) => output.runnerId === me);
  const seen = own ?? removed.outputs.find((output) => output.runnerId === ownerId);
  if (!seen) return "none";
  const exists = db.prepare("SELECT 1 FROM data_tables WHERE id = ?").get(seen.id) !== undefined;
  // Another person's table is told of only to someone who reaches it.
  if (!own && !reachableDatasetIds(scope, db).has(seen.id)) return "none";
  return back.includes(seen) ? "back" : exists ? "lost" : "deleted";
}

function sentence({ name, renamedFrom, output, readers }: Omit<StepRestoration, "message" | "removed">): string {
  if (renamedFrom !== null) {
    const still = readers.map((reader) => (reader.name ? `${reader.label} (${reader.name})` : reader.label)).join(", ");
    return `The step is back as "${name}", because "${renamedFrom}" is no longer available in this workflow. It has not run yet.` +
      (readers.length ? ` ${readers.length === 1 ? "One step still reads" : `${readers.length} steps still read`} "${renamedFrom}": ${still}. To read this step instead, change it to "${name}" there.` : "");
  }
  if (output === "back") return `The step is back, with its result "${name}".`;
  if (output === "deleted") return `The step is back. Its result "${name}" was deleted, so it has not run yet.`;
  if (output === "lost") return `The step is back. The table it had made is no longer its own, so it has not run yet.`;
  return "The step is back.";
}

/** The answer to a return: what the step was, against what it is now. */
function told(removed: RemovedStep, now: StepDefinition, output: ReturnedOutput, others: RecipeStep[], readsOf: Map<string, string[]>): StepRestoration {
  const old = declaredName(currentDefinition(removed)), name = declaredName(currentDefinition(now));
  const about = {
    name, renamedFrom: name === old ? null : old, output,
    readers: name === old || old === null ? [] : others.filter((other) => (readsOf.get(other.id) ?? []).includes(old))
      .map((other) => ({ id: other.id, operation: other.operation, label: findOperation(other.operation).label, name: declaredName(currentDefinition(other)) })),
  };
  return { removed: removed.id, ...about, message: sentence(about) };
}

/** What the step's return was answered with, when it is back already and this
 * is that request again, its answer lost: made on the version the return was
 * made on, or on the one it left. The step is told only while the workflow
 * is still at that version, so that nobody goes on from it past a change
 * they have not seen; and so the answer is still what it was, told again
 * from the steps rather than kept. */
async function answeredBefore(scope: AccountScope, recipeId: string, removedId: string, expected: unknown, db: Database) {
  if (!recordFor(scope, recipeId, removedId, db)?.cameBack) return null;
  const steps = listSteps(scope, recipeId, db);
  const readsOf = await tolerantReadsByStep(steps, (step) => stepReads(scope, step));
  const removed = recordFor(scope, recipeId, removedId, db), cameBack = removed?.cameBack;
  const step = steps.find(({ id }) => id === cameBack?.stepId);
  if (!removed || !cameBack || !step) return null;
  const { editRevision } = documentFacts({ kind: "workflow", id: recipeId }, db);
  if (expected !== editRevision && !(expected === cameBack.from && editRevision === cameBack.to)) return null;
  return { stepId: step.id, restored: told(removed, step, cameBack.output, steps.filter((other) => other !== step), readsOf), added: false };
}

/** Bring back the step a workflow lost. Answers which step it is now, what
 * came with it, and whether this request brought it. */
export async function restoreStep(scope: AccountScope, recipeId: string, removedId: string,
  options: { expectedRevision?: unknown }): Promise<{ stepId: string; restored: StepRestoration; added: boolean }> {
  const db = metadataDb();
  const record = () => {
    requirePermitted(scope, "workflow", recipeId, "edit", db);
    requireDocumentRevision(scope, { kind: "workflow", id: recipeId, expectedRevision: options.expectedRevision }, db);
    const removed = recordFor(scope, recipeId, removedId, db);
    if (!removed || removed.cameBack) throw gone();
    return removed;
  };
  const earlier = await answeredBefore(scope, recipeId, removedId, options.expectedRevision, db);
  if (earlier) return earlier;
  const asked = record();

  const reads = await stepReads(scope, asked).catch(() => [] as string[]);
  const readsOf = await tolerantReadsByStep(listSteps(scope, recipeId, db), (step) => stepReads(scope, step));

  // Committed only if nothing moved under the checks.
  return db.transaction(() => {
    const removed = record();
    const others = listSteps(scope, recipeId, db);
    const me = requireAccountScope(scope, db), standing = recipeStanding(recipeId, db);
    const home = standing?.homeId ?? standing?.ownerId ?? me, spaces = new Set([me, home]);
    const step = {
      id: removed.id, recipeId, ordinal: Math.min(removed.ordinal, others.length), operation: removed.operation,
      parameters: removed.parameters, proposedParameters: removed.proposedParameters, origin: removed.origin, proposedOrigin: removed.proposedOrigin,
      outputTableId: null, outputTableName: null, lastSuccessAt: null, createdAt: "", updatedAt: "",
    } satisfies RecipeStep;
    readsOf.set(step.id, reads);

    const old = declaredName(currentDefinition(removed));
    let outputs = takeableOutputs(removed, db).filter((output) => output.name.toLowerCase() === old);
    const mine = new Set(outputs.map((output) => output.id));
    // A step that has a result keeps its name, whatever the person who brings
    // it back calls a dataset of their own: that is about their run only, and
    // a new name would take from everybody else what the step had made them.
    const counted = outputs.length ? [home] : [...spaces];
    const held = old !== null && (siblingNames(scope, recipeId, null, db).has(old) || counted.some((account) =>
      (db.prepare("SELECT id FROM data_tables WHERE owner_id = ? AND lower(name) = ?").all(account, old) as { id: string }[]).some((table) => !mine.has(table.id))));
    let order = held ? null : orderWith(step, others, readsOf);
    if (order === null && old !== null) {
      // A free name is one no table of these spaces has, no step declares and
      // no step reads: a step that reads it means something else by it.
      const taken = new Set([...spaces].flatMap((account) => tableNamesOf(account, db)).map((table) => table.toLowerCase()));
      for (const other of [step, ...others]) { wordsOf(other.parameters, taken); wordsOf(other.proposedParameters, taken); }
      for (const sibling of siblingNames(scope, recipeId, null, db).keys()) taken.add(sibling);
      const name = deriveTableName(old, taken);
      outputs = [];
      const renamed = (parameters: Record<string, unknown>) => ({ ...parameters, name });
      step.parameters = renamed(step.parameters);
      step.proposedParameters = step.proposedParameters && renamed(step.proposedParameters);
      order = orderWith(step, others, readsOf);
    }
    const output = outputSeen(scope, standing?.ownerId ?? null, removed, outputs, db);
    const stepId = returnStep(scope, recipeId, { removed, step, outputs, order: order ?? [...others.map((other) => other.id), step.id], output }, db, options);
    return { stepId, restored: told(removed, step, output, others, readsOf), added: true };
  }).immediate();
}
