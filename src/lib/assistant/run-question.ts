import { OPERATIONS } from "@/lib/operations/catalog";
import { saidOf } from "@/lib/query/plain-engine";
import { valuesAt } from "./action-metadata";
import { shortWords } from "./short-words";

/**
 * What the question before a workflow's run says then happens.
 *
 * The plan has the answer for each node: whether it runs, whether it runs
 * with a change that waits, and otherwise what stops it. Whoever is asked
 * reads it in the question, by the names the canvas shows.
 */

/** One node of a plan, as the recipe API answers it. */
export interface PlannedStep {
  stepId: string;
  runs: boolean;
  changed: boolean;
  /** The node it needs, or a code; then the reason says what is wrong. */
  stoppedBy: string | null;
  stoppedReason: string | null;
}

/** How many nodes one sentence names, and how many get a sentence each. */
const NAMED = 8;

function namesOf(recipe: unknown): Map<string, string> {
  const names = new Map<string, string>();
  for (const step of valuesAt(recipe, "recipe.steps.*")) {
    const text = (path: string) => valuesAt(step, path).find((value): value is string => typeof value === "string" && value !== "");
    const id = text("id"), name = text("output.name") ?? text("proposedParameters.name") ?? text("parameters.name");
    const label = OPERATIONS.find((operation) => operation.id === text("operation"))?.label;
    if (id && label) names.set(id, name ? `"${shortWords(name)}" (${label})` : label);
  }
  return names;
}

export function runQuestion(plan: readonly PlannedStep[], recipe: unknown): string {
  const names = namesOf(recipe), nameOf = (id: string) => names.get(id) ?? `a node (${id})`;
  const named = (steps: readonly PlannedStep[]) =>
    steps.slice(0, NAMED).map(({ stepId }) => nameOf(stepId)).join(", ") + (steps.length > NAMED ? ` and ${steps.length - NAMED} more` : "");
  const running = plan.filter((step) => step.runs), changed = running.filter((step) => step.changed), stopped = plan.filter((step) => !step.runs);
  const why = ({ stepId, stoppedBy, stoppedReason }: PlannedStep) => stoppedReason !== null
    ? `${nameOf(stepId)} does not run: ${shortWords(saidOf(stoppedReason).message)}`
    : `${nameOf(stepId)} does not run, because it needs ${stoppedBy === null ? "another node" : nameOf(stoppedBy)}.`;
  return [
    running.length === 1 ? `1 node runs: ${named(running)}. It creates or replaces its output table.`
      : `${running.length} nodes run in this order: ${named(running)}. They create or replace their output tables.`,
    ...(changed.length ? [`${named(changed)} ${changed.length === 1 ? "was changed and runs" : "were changed and run"} with the change.`] : []),
    ...stopped.slice(0, NAMED).map(why),
    ...(stopped.length > NAMED ? [`${stopped.length - NAMED} more nodes do not run.`] : []),
  ].join(" ");
}
