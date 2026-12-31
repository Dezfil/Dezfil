"use client";

import type { CSSProperties } from "react";
import { useStepLine } from "../auth/step-line";
import { SaveStatusChip, SaveStatusCorner } from "../ui/SaveStatusChip";
import { SaveWatch } from "../save-again";
import { useSaveLine } from "../use-save-line";
import { RunCards } from "./RunCards";
import { SaveCards } from "./SaveCards";
import { StaleCard } from "./StaleCard";
import { StandingState } from "./StandingState";
import type { UnsavedChange } from "./unsaved-changes";
import { useViewOnly } from "./view-only";
import { useCanvasRecovery } from "./WorkflowRecovery";
import { useWorkflowStates } from "./workflow-states";
import styles from "./CanvasSaveStatus.module.css";

/** Where a canvas has no document of its own, nothing waits. */
const NOTHING = new SaveWatch();

/** What there is to read or to do about the workflow, a card each: work that
 * is not saved first, then the run, then what the page always is for this
 * reader. */
export function WorkflowStateCards({ changes = [], seen = true }: {
  changes?: readonly UnsavedChange[];
  /** The changes can be seen beside the cards, on the canvas. */
  seen?: boolean;
}) {
  const { stale } = useCanvasRecovery();
  const viewOnly = useViewOnly();
  return (
    <>
      {stale ? <StaleCard changes={changes} seen={seen} /> : <SaveCards changes={changes} />}
      <RunCards />
      {viewOnly ? <StandingState /> : null}
    </>
  );
}

/** The line about a change that waits for the server, for a page that has no
 * room for the canvas and its corner. */
export function WorkflowSaveLine() {
  const { stale, document } = useCanvasRecovery();
  const { line } = useSaveLine(document?.saves ?? NOTHING);
  return <SaveStatusChip channels={stale ? [] : [line]} />;
}

/**
 * What state the workflow is in, at the canvas's top-left overlay corner:
 * work that is not saved first, then the run, then what the page always is
 * for this reader. What passes by itself (Saving…, Saved, an import that
 * stopped) is the one line under them.
 *
 * The canvas's own bottom notices and its lock pill are a different concern
 * (the operation's status, not the document's) and are not touched.
 */
export function CanvasSaveStatus({ changes = [], covered = 0 }: {
  /** What this page holds that the server does not. */
  changes?: readonly UnsavedChange[];
  /** What an open panel and the assistant take of the canvas on the right. */
  covered?: number;
}) {
  const { stale, document } = useCanvasRecovery();
  const { whisper, failedSave, failedRename } = useWorkflowStates();
  // An edit that had to wait for the server has its own line, in place of
  // the whisper's "Saving…" and "Saved". A card that tries again says so.
  const { line } = useSaveLine(document?.saves ?? NOTHING);
  const step = useStepLine();
  const quiet = whisper !== null && whisper.owner !== "import"
    && (stale || line.on || step.saving || (whisper.saving && (whisper.owner === "rename" ? failedRename : failedSave)?.trying));
  return (
    <SaveStatusCorner className={styles.canvasCorner} style={{ "--covered": `${covered}px` } as CSSProperties} data-save-status-corner>
      <WorkflowStateCards changes={changes} />
      <SaveStatusChip channels={[
        { key: "whisper", announce: true, message: whisper && !quiet ? { text: whisper.text } : null },
        ...(stale ? [] : [line]),
        step.line,
      ]} />
    </SaveStatusCorner>
  );
}
