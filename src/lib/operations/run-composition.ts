import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { ApiError, EvaluationCancelled } from "@/lib/api/errors";
import { AuthError } from "@/lib/auth/errors";
import { isRefusal } from "@/lib/query/bounded";
import { workflowEvaluation } from "@/lib/query/context";
import type { MemberIdentity } from "@/lib/metadata/owned-cascades";
import type { RecipeStep } from "@/lib/metadata/recipes";
import { findOperation } from "./catalog";
import { bindStatement } from "./materialize";
import { admitOwned, refuseTakenName } from "./run-admission";
import { checkOtherReads } from "./run-reads";
import { settingsProblem } from "./settings-problem";
import { planPublication } from "./step-run";

/**
 * Which steps of a run can run.
 *
 * **Each step is checked for itself, when the run is composed.** One wrong
 * value is not the workflow's: the step that has it is stopped, with its
 * reason, and so is every step that needs its result. The others run. The
 * question before a run and the run itself are both answered from here, so
 * they cannot disagree.
 *
 * **The check reads no rows.** It refuses what a run refuses at admission from
 * the definition, the registry and the columns: a missing or impossible value,
 * a table or a column that is not there, a name something else holds, a query
 * that does not bind. What only the data can say stays the run's to find out,
 * and a check that could not finish stops nothing.
 *
 * **A step that reads what this run has still to make is checked by its
 * settings, and by whatever else it reads.** The table that stands there now
 * is not the one it will read, but a mask or a second table that nobody makes
 * is as missing before the run as it would be in it.
 */

/** Why a member does not run: `by` is the id of the step it waits for, or a
 * code, and then `reason` says in words what is wrong. */
export interface Stop { by: string; reason: string | null }

/** Held back by whoever asks for the run: they have a change for the step that
 * could not be saved, and running it would use the settings from before. */
export const HELD_BACK = "held_back";
const HELD_REASON = "A value typed for this step is wrong and is not saved. Correct it, then run again.";

/** How many steps are checked at once: each check opens a connection. */
const AT_ONCE = 4;
/** A query is bound, not run. One that takes this long to bind is left to its run. */
const BIND_MS = 5_000;

export interface Composition {
  recipeId: string;
  /** The run's members, in the order they run. */
  members: RecipeStep[];
  /** What each step of the workflow reads of the others. */
  graph: ReadonlyMap<string, string[]>;
  /** Steps whose query could not be read at all. */
  unreadable: ReadonlyMap<string, ApiError>;
  heldBack: ReadonlySet<string>;
}

/** The members that do not run, each with what stops it. */
export async function stoppedMembers(scope: AccountScope, { recipeId, members, graph, unreadable, heldBack }: Composition): Promise<Map<string, Stop>> {
  const inRun = new Map(members.map((step) => [step.id, step]));
  const problems = new Map<string, ApiError>();
  const waiting = members.filter((step) => !heldBack.has(step.id));
  const checkNext = async (): Promise<void> => {
    for (let step = waiting.shift(); step; step = waiting.shift()) {
      const made = (graph.get(step.id) ?? []).flatMap((id) => inRun.get(id) ?? []);
      const problem = unreadable.get(step.id) ?? await problemOf(scope, recipeId, step, made);
      if (problem) problems.set(step.id, problem);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, checkNext));
  const stops = new Map<string, Stop>();
  // A step stands after what it reads, so one pass carries a stop all the way.
  for (const { id } of members) {
    const problem = problems.get(id), needs = (graph.get(id) ?? []).find((step) => stops.has(step));
    if (heldBack.has(id)) stops.set(id, { by: HELD_BACK, reason: HELD_REASON });
    else if (problem) stops.set(id, { by: problem.code, reason: problem.message });
    else if (needs) stops.set(id, { by: needs, reason: null });
  }
  return stops;
}

/** What the step's own run would be refused for, or null. `made` are the
 * steps of this run whose results it reads. */
async function problemOf(scope: AccountScope, recipeId: string, step: RecipeStep, made: RecipeStep[]): Promise<ApiError | null> {
  requireAccountScope(scope);
  try {
    const { running, replaceTable } = planPublication(scope, step.id);
    const evaluation = workflowEvaluation(scope, recipeId);
    if (made.length > 0) {
      const problem = settingsProblem(step.operation, running);
      if (problem) return problem;
      refuseTakenName(scope, String(running.name), replaceTable);
      await checkOtherReads(scope, evaluation, { operation: step.operation, running, made }, BIND_MS);
      return null;
    }
    const { sql } = await admitOwned(scope, { operation: step.operation, parameters: running, subject: step.id }, replaceTable, evaluation, { rows: false });
    // A tool's statement is ours and its tables were looked up; a person's
    // query is bound, which finds the table or the column that is not there.
    if (step.operation === "sql_step") await bindStatement(evaluation, sql, BIND_MS);
    return null;
  } catch (error) {
    if (isRefusal(error)) return error;
    // Nobody signed in to run anything, or nobody left to answer.
    if (error instanceof AuthError || error instanceof EvaluationCancelled) throw error;
    if (!(error instanceof ApiError)) console.error(`[operations] step ${step.id} could not be checked before its run:`, error);
    return null;
  }
}

/** The refusal of a run no step of which can run, naming the first and its
 * reason; null when there is something to run. */
export function nothingRuns(members: MemberIdentity[], stops: ReadonlyMap<string, Stop>): ApiError | null {
  if (members.some((member) => !stops.has(member.stepId))) return null;
  // The others only wait for one of these.
  const first = members.find((member) => stops.get(member.stepId)!.reason !== null)!;
  const label = findOperation(first.operation!).label;
  return new ApiError(
    "no_step_can_run",
    `No step can run, so nothing started. The first is ${first.name ? `"${first.name}" (${label})` : label}: ${stops.get(first.stepId)!.reason}`,
    409,
  );
}
