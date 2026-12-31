"use client";

import { useCallback } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import type { Part } from "../document-states/halt";
import { waitingWords } from "../document-states/halt-words";
import { saverOf } from "../document-states/saver";
import { useLaterVersion } from "../document-states/use-later-version";
import { stepTitle } from "./unsaved-changes";
import type { WorkflowDocument } from "./workflow-document";
import { useWorkflowFacts } from "./workflow-facts";
import { fetchWorkflowChange } from "./workflow-read";
import { useCanvasRecovery } from "./WorkflowRecovery";

/** Why nothing on this canvas can be changed now, as every control that would
 * change it says it; null while it can. */
export function useWorkflowWaits(): string | null {
  const { document, halt } = useCanvasRecovery();
  const { later, reader } = useWorkflowFacts();
  return halt && waitingWords(halt, later === undefined ? undefined : saverOf(later, document?.recipe ?? null, reader), "workflow");
}

/** What happened to a workflow a save was refused for: who saved the newer
 * version, that the step is not in it any more, or that it is gone. Who took
 * a step out is on no record. */
export function useLaterWorkflow(document: WorkflowDocument, { id, stale, reader, operations }: {
  id: string;
  stale: boolean;
  reader: string | null;
  operations: readonly OperationDef[];
}) {
  const read = useCallback((part: Part | null) => fetchWorkflowChange(id, part), [id]);
  const named = useCallback((part: Part) => {
    const step = document.step(part.id);
    return step ? stepTitle(step, document.recipe!.steps, operations) : null;
  }, [document, operations]);
  return useLaterVersion(document, stale, read, { reader, named });
}
