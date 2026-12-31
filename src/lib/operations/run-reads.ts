import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { accountSqlNames } from "@/lib/metadata/accounts";
import type { RecipeStep } from "@/lib/metadata/recipes";
import { qualifiedNameParts } from "@/lib/query/qualified-name";
import { nameAsRead } from "@/lib/query/reference-forms";
import type { DatasetScope } from "@/lib/query/access";
import { findOperation } from "./catalog";
import { inputTable, str } from "./compile-support";
import { bindReads } from "./materialize";
import { dependenciesWithin, outputNames } from "./recipe-order";

/**
 * What a step reads of the run that carries it, and what it reads besides.
 *
 * **A run makes the datasets of whoever starts it.** For that person
 * `ada.roads`, their own dataset named in full, is what the step that makes
 * `roads` is about to replace, as much as the plain name is. For anybody else
 * it is Ada's dataset, which this run leaves alone.
 */

/** The runner's own name in SQL: with it they name a step's result in full. */
function sqlNameOf(scope: AccountScope): string | undefined {
  const me = requireAccountScope(scope);
  return accountSqlNames([me]).get(me);
}

/** The one name of what a tool's setting says: it may write `main.roads` for
 * `roads`, as a query may, and reads the same dataset. */
const inputAsRead = (written: string): string => nameAsRead(qualifiedNameParts(written) ?? [written]) ?? written.toLowerCase();

/** The steps this one must wait for in a run of this person's. By any but the
 * plain name it waits only for a step before it: the order of a workflow is
 * kept by plain names, and two steps that named each other would both wait. */
export function producersOf(scope: AccountScope, steps: RecipeStep[], step: RecipeStep, reads: string[]): string[] {
  const mine = sqlNameOf(scope), read = new Set(reads.map(inputAsRead));
  const before = steps.filter((other) => other.ordinal < step.ordinal && outputNames(other).some((name) => read.has(name) || read.has(`${mine}.${name}`)));
  return [...new Set([...dependenciesWithin(steps, reads), ...before].map((producer) => producer.id))];
}

/** Refuse a step for a dataset that is not there for the runner, among those
 * the run does not make. What it reads of `made`, the steps of this run it
 * waits for, is looked at once they have run. */
export async function checkOtherReads(
  scope: AccountScope,
  evaluation: DatasetScope,
  { operation, running, made }: { operation: string; running: Record<string, unknown>; made: RecipeStep[] },
  budgetMs: number,
): Promise<void> {
  const mine = sqlNameOf(scope);
  const awaited = new Set(made.flatMap(outputNames).flatMap((name) => [name, `${mine}.${name}`]));
  const { inputs } = findOperation(operation);
  for (const { name: input } of inputs) {
    const name = str(running, input);
    if (name && !awaited.has(inputAsRead(name))) inputTable(evaluation, name, input);
  }
  if (inputs.length > 0) return;
  await bindReads(evaluation, str(running, "sql"), (parts) => awaited.has(nameAsRead(parts) ?? ""), budgetMs);
}
