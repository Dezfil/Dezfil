"use client";

import { nothing } from "../builder/history-words";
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
  // A run, an undo and a redo leave no change of the person's own unsaved.
  const step = document?.haltedStep ?? null;
  const came = step === "run" ? "The run didn’t start." : step && `${nothing(step)}.`;
  const told = came && changes.length === 0 ? came : [step === "run" ? came : null, refusedWords(changes, seen)].filter(Boolean).join(" ");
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
