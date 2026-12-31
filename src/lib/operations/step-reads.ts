import type { DatasetScope } from "@/lib/query/access";
import type { ApiError } from "@/lib/api/errors";
import { boundedEvaluation, isRefusal } from "@/lib/query/bounded";
import type { RecipeStep } from "@/lib/metadata/recipes";
import { findOperation } from "./catalog";
import { queryInputs } from "./inputs";

/**
 * What tables a step would read.
 *
 * Two questions need this answer and neither can wait for the step to run: the
 * backward-only rule, checked when an edit or a reorder is made, and a
 * cascade's ordering, which has to know what a member depends on *before* it
 * has ever produced anything.
 *
 * **It is the parse, never a text scan.** `table-deps.ts` matches table names
 * in SQL text and deliberately over-matches — a name inside a string literal
 * counts — which is right for the tile path it serves and wrong here, where an
 * over-match would refuse a legal edit or invent a dependency that serialises a
 * cascade for no reason.
 *
 * **A verb that declares its inputs is read from its parameters.** It names its
 * tables directly, so no engine round trip is needed, and the answer is
 * available even for a step whose inputs do not exist yet — which is exactly
 * the case a fresh recipe's cascade has to plan.
 */
export type StepDefinition = Pick<
  RecipeStep,
  "operation" | "parameters" | "proposedParameters"
>;

/** The definition a read is about: a pending edit over the active one
 * (G3). One rule, shared by the tolerant view and the strict
 * dependencies read, so the two can never disagree about WHICH
 * definition they describe. */
export function currentDefinition(
  step: StepDefinition,
): Record<string, unknown> {
  return step.proposedParameters ?? step.parameters;
}

/** A verb that declares its inputs names them in its parameters; null
 * says the definition is SQL and needs the parser. */
export function declaredReads(step: StepDefinition): string[] | null {
  const params = currentDefinition(step);
  const operation = findOperation(step.operation);
  if (operation.inputs.length === 0) return null;
  return operation.inputs
    .map((input) => params[input.name])
    .filter((v): v is string => typeof v === "string" && v !== "")
    .map((v) => v.toLowerCase());
}

/**
 * Every table a step reads, as it writes them: plain names, and
 * `<sql name>.<dataset>` for another person's dataset, which is external
 * even when an output of the workflow shares its dataset's name. A verb
 * names its inputs already in that form; a SQL step's qualified reads are
 * kept beside its plain ones, once each, lower-cased as the plain ones are.
 * No consumer takes a qualified read for one of the workflow's own outputs:
 * those are found by plain name only.
 */
export async function stepReads(scope: DatasetScope, step: StepDefinition): Promise<string[]> {
  const declared = declaredReads(step);
  if (declared !== null) return declared;

  const params = currentDefinition(step);
  const sql = typeof params.sql === "string" ? params.sql : "";
  if (!sql) return [];
  // The parse alone: a table named here need not exist yet, and asking the
  // registry would drop exactly the dependencies a not-yet-run producer
  // creates.
  return boundedEvaluation(async (conn) => {
    const { tables, external } = await queryInputs(conn, sql, () => null);
    const qualified = [...new Set(external.map((name) => name.toLowerCase()))].sort();
    return [...tables, ...qualified];
  }, { scope, again: true });
}

/**
 * Every step's read set, which is what a whole-recipe check or plan needs.
 *
 * One step whose SQL is refused rejects the whole map, unless the caller takes
 * refusals: that step then reads nothing and is reported. Only what is wrong
 * with the statement is one. A read that ran out of time or lost its engine
 * still rejects, because a dependency nobody could read is not one that is not
 * there.
 */
export async function readsByStep(
  scope: DatasetScope,
  steps: RecipeStep[],
  onRefused?: (stepId: string, refusal: ApiError) => void,
): Promise<Map<string, string[]>> {
  const entries = await Promise.all(
    steps.map(async (s) => [s.id, await stepReads(scope, s).catch((error: unknown) => {
      if (!onRefused || !isRefusal(error)) throw error;
      onRefused(s.id, error);
      return [];
    })] as const),
  );
  return new Map(entries);
}
