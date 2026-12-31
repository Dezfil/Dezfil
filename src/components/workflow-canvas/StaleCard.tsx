"use client";

import { StaleDocumentCard } from "../document-states/StaleDocumentCard";
import { saverOf } from "../document-states/saver";
import { refusedWords, type UnsavedChange } from "./unsaved-changes";
import { useWorkflowFacts } from "./workflow-facts";
import { useCanvasRecovery } from "./WorkflowRecovery";

/** What a workflow's canvas says once it can save nothing more. */
export function StaleCard({ changes, seen }: { changes: readonly UnsavedChange[]; seen?: boolean }) {
  const { document, recover, halt } = useCanvasRecovery();
  const { later, askLater, reader } = useWorkflowFacts();
  if (!halt) return null;
  return (
    <StaleDocumentCard
      noun="workflow"
      halt={halt}
      saver={later === undefined ? undefined : saverOf(later, document?.recipe ?? null, reader)}
      changes={changes}
      told={refusedWords(changes, seen)}
      onAsk={askLater}
      onReload={() => recover?.()}
    />
  );
}
