import { useStanding } from "../ui/use-standing";
import type { WorkflowRunner } from "./use-workflow-run";

/** What a run that was asked for says while a change is still to be saved. */
export const RUN_WAITS = "Your last change is not saved yet. The run starts as soon as it is.";
/** The same in the line that tells how the run goes. */
export const RUN_WAITS_FOR = "Waiting for your last change";
/** A save is seldom slower: until then it is part of the press. */
export const WAITS_AFTER_MS = 600;

/** The step whose run waits for the page's last change and has no question
 * open to say so, or "all"; null until it has waited longer than a save takes. */
export function useRunWaits({ state: { waits = null } }: Pick<WorkflowRunner, "state">): string | null {
  return useStanding(waits !== null, WAITS_AFTER_MS, waits ?? "") ? waits : null;
}
