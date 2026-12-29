import type { ActionEffects } from "@/lib/assistant/action-metadata";
import type { RecoveryAction } from "@/lib/assistant/runs";

const writes = (effects: ActionEffects | undefined) => effects?.readOnly === false && effects.writes.length > 0;

/** The action ran and changed something, for certain. */
export const changedSomething = ({ status, effects }: { status: string; effects?: ActionEffects }) =>
  (status === "succeeded" || status === "accepted") && writes(effects);

/** Product effects, including uncertain mutations, reconcile authoritative
 * builder state. Read-only POSTs and refused/unfinished actions do not. */
export function requiresRefresh(actions: RecoveryAction[]): boolean {
  return actions.some((action) => changedSomething(action) || (action.status === "uncertain" && writes(action.effects)));
}
