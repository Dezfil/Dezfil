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
  // A run changes nothing, so it leaves no change of its own unsaved.
  const notRun = document?.haltedStep === "run" ? "The run didn’t start." : null;
  const told = notRun && changes.length === 0 ? notRun : [notRun, refusedWords(changes, seen)].filter(Boolean).join(" ");
  return (
    <StaleDocumentCard
      noun="workflow"
      halt={halt}
      saver={later === undefined ? undefined : saverOf(later, document?.recipe ?? null, reader)}
      changes={changes}
      told={told}
      onAsk={askLater}
      onReload={() => recover?.()}
    />
  );
}
