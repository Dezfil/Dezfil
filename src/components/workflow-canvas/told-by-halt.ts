"use client";

import type { RunRefusal } from "./use-run-confirm";
import { useCanvasRecovery } from "./WorkflowRecovery";

/** What a run is refused with where it is the workflow that takes nothing
 * more: it has a newer version, is not there or is not this person's to run. */
const HALTING = new Set(["stale_revision", "not_found", "forbidden"]);

/** Whether the page's card about the workflow, with the way on, already says
 * that this run did not start. */
export function useToldByHalt(refusal: RunRefusal | null): boolean {
  const { document, halt } = useCanvasRecovery();
  return halt !== null && document?.haltedStep === "run" && refusal !== null && HALTING.has(refusal.code);
}
