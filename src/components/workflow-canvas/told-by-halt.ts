"use client";

import { OF_THE_WORKFLOW, type RunRefusal } from "./use-run-confirm";
import { useCanvasRecovery } from "./WorkflowRecovery";

/** Whether the page's card about the workflow, with the way on, already says
 * that this run did not start. */
export function useToldByHalt(refusal: RunRefusal | null): boolean {
  const { document, halt } = useCanvasRecovery();
  return halt !== null && document?.haltedStep === "run" && refusal !== null && OF_THE_WORKFLOW.has(refusal.code);
}
