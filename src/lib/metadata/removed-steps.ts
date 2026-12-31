import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { metadataDb } from "./db";
import type { LayoutPosition } from "./recipe-layouts";
import { recordOutput } from "./recipe-outputs";

/**
 * What the server knows of a step that was removed from a workflow, so that
 * it can be brought back as it was.
 *
 * **Written by the removal itself, in its transaction, and never by a
 * caller.** Which dataset a step owned decides whose table a later run may
 * replace; a page or a program that could name it on the way back could take
 * any table. It names the removed step, and everything else is read here.
 *
 * **A result is kept per person, as it was made per person**, with what that
 * run read. Only a table that was still its runner's own under the recorded
 * name is one: what became of it since is asked when the step comes back.
 *
 * The record belongs to its workflow and goes with it. What had been taken
 * out of a workflow is not for whoever comes to it later: the record names
 * who removed the step, as only they and the workflow's owner may ask for it,
 * and it goes when the workflow has its next owner or its next project. Taken
 * out of a project and put back there, the workflow keeps it. With
 * a deleted account go the records of what it had removed, and its results
 * in the others.
 */

/** How many removed steps a workflow keeps, the newest. */
export const REMOVED_STEPS_KEPT = 50;
/** The most one record may hold, with everything in it. A step beyond it is
 * removed without one. */
export const REMOVED_STEP_MAX_BYTES = 256 * 1024;
/** What a removal leaves free of that, for the receipt of the step's return. */
const RECEIPT_BYTES = 1024;

export interface RemovedRead {
  inputTableId: string;
  inputTableName: string;
  boundArtifact: string;
  recordedAt: string;
}

/** One person's result of the step: their own dataset when the step went. */
export interface RemovedOutput {
  runnerId: string;
  id: string;
  name: string;
  jobId: string | null;
  runId: string | null;
  succeededAt: string;
  reads: RemovedRead[];
}

export interface RemovedStep {
  /** The identity the step had, which names its record. */
  id: string;
  /** The account that removed it. No answer names it. */
  removedBy: string;
  operation: string;
  parameters: Record<string, unknown>;
  proposedParameters: Record<string, unknown> | null;
  origin: Record<string, unknown> | null;
  proposedOrigin: Record<string, unknown> | null;
  /** Its place in the order, counted from zero. */
  ordinal: number;
  /** Where it stood on the canvas, when that was stored. */
  position: LayoutPosition | null;
  outputs: RemovedOutput[];
  /** Its return, once it is back. */
  cameBack: StepReturn | null;
}

/** What came of the result a caller saw on a step that was removed. */
export type ReturnedOutput = "back" | "deleted" | "lost" | "none";

/** The receipt of a return: which step it is now, what came of its result,
 * and the workflow's edit revisions before and after it. Names are not
 * repeated here: the steps have them. */
export interface StepReturn {
  stepId: string;
  output: ReturnedOutput;
  from: string | null;
  to: string | null;
}

/** Record a step that `removedBy` is about to remove. Inside the removal's
 * transaction, before the row goes. */
export function rememberRemovedStep(stepId: string, removedBy: string, db: Database = metadataDb()): void {
  const step = db.prepare("SELECT recipe_id FROM recipe_steps WHERE id = ?").get(stepId) as { recipe_id: string } | undefined;
  if (!step) return;
  db.prepare(`INSERT INTO removed_steps
      (id, recipe_id, operation, parameters, proposed_parameters, origin, proposed_origin, ordinal, position, removed_by, removed_at)
    SELECT s.id, s.recipe_id, s.operation, s.parameters, s.proposed_parameters, s.origin, s.proposed_origin, s.ordinal,
      (SELECT j.value FROM recipe_layouts l, json_each(l.document, '$.steps') j WHERE l.recipe_id = s.recipe_id AND j.key = s.id), ?, ?
    FROM recipe_steps s WHERE s.id = ?`).run(removedBy, new Date().toISOString(), stepId);
  db.prepare(`INSERT INTO removed_step_outputs
      (step_id, runner_id, output_table_id, output_table_name, job_id, run_id, succeeded_at, reads)
    SELECT o.step_id, o.runner_id, o.output_table_id, o.output_table_name, o.job_id, o.run_id, o.succeeded_at,
      (SELECT json_group_array(json_object('inputTableId', e.input_table_id, 'inputTableName', e.input_table_name,
          'boundArtifact', e.bound_artifact, 'recordedAt', e.recorded_at))
        FROM lineage_edges e WHERE e.step_id = o.step_id AND e.runner_id = o.runner_id)
    FROM step_runner_outputs o
    JOIN data_tables t ON t.id = o.output_table_id AND t.name = o.output_table_name AND t.owner_id = o.runner_id
    WHERE o.step_id = ?`).run(stepId);
  keepWithin(REMOVED_STEP_MAX_BYTES - RECEIPT_BYTES, stepId, db);
  db.prepare(`DELETE FROM removed_steps WHERE recipe_id = @recipe AND id NOT IN
    (SELECT id FROM removed_steps WHERE recipe_id = @recipe ORDER BY removed_at DESC, rowid DESC LIMIT ${REMOVED_STEPS_KEPT})`)
    .run({ recipe: step.recipe_id });
}

const STEP_TEXTS = ["id", "recipe_id", "operation", "parameters", "proposed_parameters", "origin", "proposed_origin", "position", "removed_by", "removed_at", "came_back"];
const OUTPUT_TEXTS = ["step_id", "runner_id", "output_table_id", "output_table_name", "job_id", "run_id", "succeeded_at", "reads"];
const bytesOf = (columns: string[]) => columns.map((column) => `COALESCE(length(CAST(${column} AS BLOB)), 0)`).join(" + ");

/** Drop a record that has grown past what it may hold. Asked after every
 * write of one. */
function keepWithin(limit: number, stepId: string, db: Database): void {
  const { bytes } = db.prepare(`SELECT (SELECT ${bytesOf(STEP_TEXTS)} FROM removed_steps WHERE id = @id)
      + (SELECT COALESCE(SUM(${bytesOf(OUTPUT_TEXTS)}), 0) FROM removed_step_outputs WHERE step_id = @id) AS bytes`)
    .get({ id: stepId }) as { bytes: number };
  if (bytes > limit) forgetRemovedStep(stepId, db);
}

interface Row {
  id: string;
  operation: string;
  parameters: string;
  proposed_parameters: string | null;
  origin: string | null;
  proposed_origin: string | null;
  ordinal: number;
  position: string | null;
  removed_by: string;
  came_back: string | null;
}

/** The record of a step this workflow lost, or null: it was never here, or
 * its record is gone. */
export function removedStep(recipeId: string, stepId: string, db: Database = metadataDb()): RemovedStep | null {
  const row = db.prepare("SELECT * FROM removed_steps WHERE id = ? AND recipe_id = ?").get(stepId, recipeId) as Row | undefined;
  if (!row) return null;
  const parse = (value: string | null) => (value === null ? null : JSON.parse(value) as Record<string, unknown>);
  const outputs = db.prepare(`SELECT runner_id AS runnerId, output_table_id AS id, output_table_name AS name, job_id AS jobId,
      run_id AS runId, succeeded_at AS succeededAt, reads FROM removed_step_outputs WHERE step_id = ? ORDER BY succeeded_at, runner_id`)
    .all(stepId) as (Omit<RemovedOutput, "reads"> & { reads: string })[];
  return {
    id: row.id,
    removedBy: row.removed_by,
    operation: row.operation,
    parameters: parse(row.parameters) ?? {},
    proposedParameters: parse(row.proposed_parameters),
    origin: parse(row.origin),
    proposedOrigin: parse(row.proposed_origin),
    ordinal: row.ordinal,
    position: parse(row.position) as LayoutPosition | null,
    outputs: outputs.map((output) => ({ ...output, reads: JSON.parse(output.reads) as RemovedRead[] })),
    cameBack: parse(row.came_back) as StepReturn | null,
  };
}

/** The recorded results that are still the step's to take: the dataset by
 * its identity, under the recorded name, its runner's own, and no other
 * step's. A new table under the old name is not the old result. */
export function takeableOutputs(removed: RemovedStep, db: Database = metadataDb()): RemovedOutput[] {
  const own = db.prepare(`SELECT 1 FROM data_tables t WHERE t.id = @id AND t.name = @name AND t.owner_id = @runnerId
    AND NOT EXISTS (SELECT 1 FROM step_runner_outputs o WHERE o.output_table_id = t.id)
    AND NOT EXISTS (SELECT 1 FROM recipe_steps s WHERE s.output_table_id = t.id)`);
  return removed.outputs.filter(({ id, name, runnerId }) => own.get({ id, name, runnerId }) !== undefined);
}

/** Give a step its recorded results, each to the person who made it, with
 * the job, the run and the time it was made in and what it read. */
export function attachOutputs(stepId: string, outputs: readonly RemovedOutput[], db: Database = metadataDb()): void {
  const edge = db.prepare(`INSERT INTO lineage_edges
      (id, step_id, output_table_id, input_table_id, input_table_name, bound_artifact, recorded_at, runner_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  // The newest is recorded last: it is the one the step itself names.
  for (const output of [...outputs].sort((a, b) => (a.succeededAt < b.succeededAt ? -1 : 1))) {
    recordOutput(stepId, output, output.succeededAt, db, { accountId: output.runnerId, jobId: output.jobId, runId: output.runId });
    for (const read of output.reads) {
      edge.run(randomUUID(), stepId, output.id, read.inputTableId, read.inputTableName, read.boundArtifact, read.recordedAt, output.runnerId);
    }
  }
}

/** The step is back. Its record keeps a receipt, so that a request sent again
 * learns which step it is, and gives up the results. */
export function recordReturn(stepId: string, cameBack: StepReturn, db: Database = metadataDb()): void {
  db.prepare("UPDATE removed_steps SET came_back = ? WHERE id = ?").run(JSON.stringify(cameBack), stepId);
  db.prepare("DELETE FROM removed_step_outputs WHERE step_id = ?").run(stepId);
  keepWithin(REMOVED_STEP_MAX_BYTES, stepId, db);
}

function forgetRemovedStep(stepId: string, db: Database): void {
  db.prepare("DELETE FROM removed_steps WHERE id = ?").run(stepId);
}

/** Drop every record a workflow has: other people may edit it from now on. */
export function forgetRemovedSteps(recipeId: string, db: Database = metadataDb()): void {
  db.prepare("DELETE FROM removed_steps WHERE recipe_id = ?").run(recipeId);
}
