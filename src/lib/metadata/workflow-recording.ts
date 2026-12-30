import type { Database } from "better-sqlite3";
import type { AccountScope } from "@/lib/auth/scope";
import { stableJson } from "./history";
import { getRecipe, getStep, listSteps, promoteProposal } from "./recipes";
import { advanceExecutableRevision, recordDocumentChanges } from "./revisions";

/** Executable meaning excludes names, layout and run/output bookkeeping. */
function executable(id: string, db: Database) {
  return stableJson(listSteps(id, db).map(step => ({
    id: step.id, ordinal: step.ordinal, operation: step.operation,
    parameters: step.parameters, proposedParameters: step.proposedParameters,
    origin: step.origin, proposedOrigin: step.proposedOrigin,
  })));
}

/** Compare the accepted definition inside its write transaction. Repository
 * clocks and run output associations are deliberately not edit evidence. */
export function recordWorkflowEdit<T>(scope: AccountScope, id: string, apply: () => T, db: Database): T {
  return db.transaction(() => {
    const before = getRecipe(id, db), definition = executable(id, db);
    const value = apply();
    const after = getRecipe(id, db), definitionChanged = definition !== executable(id, db);
    if (before && after && (before.name !== after.name || definitionChanged)) {
      recordDocumentChanges(scope, [{ kind: "workflow", id, executable: definitionChanged }], db);
    }
    return value;
  })();
}
export function recordStepEdit<T>(scope: AccountScope, id: string, apply: () => T, db: Database): T {
  const step = getStep(id, db);
  return step ? recordWorkflowEdit(scope, step.recipeId, apply, db) : apply();
}
/**
 * The end of a successful run: the settings it ran are the ones that count.
 *
 * That is no edit. What the step does on its next run is the same before and
 * after, so every save states the same intention from either version, and one
 * that meets the end of a run is not refused as if somebody else had written.
 * The writes whose answer would differ do not rest on the version: an edit
 * without settings starts from the settings that wait, where settings came
 * from is judged against those first, and discarding a change that waits no
 * more is refused in its own words. The executable generation does move:
 * another run was admitted for the definition before this one.
 */
export function recordStepPromotion(recipeId: string, stepId: string, db: Database): void {
  db.transaction(() => {
    const definition = executable(recipeId, db);
    promoteProposal(stepId, db);
    if (definition !== executable(recipeId, db)) advanceExecutableRevision(recipeId, db);
  })();
}
