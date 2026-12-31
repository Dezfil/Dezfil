"use client";

import { useCallback } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import type { Part } from "../document-states/halt";
import { useLaterVersion } from "../document-states/use-later-version";
import { stepTitle } from "./unsaved-changes";
import type { WorkflowDocument } from "./workflow-document";
import { fetchWorkflowChange } from "./workflow-read";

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
