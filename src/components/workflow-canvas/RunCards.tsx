"use client";

import { useState } from "react";
import { Button } from "../ui/Button";
import { StateCard, StateNews } from "../ui/StateCard";
import type { RunRefusal } from "./use-run-confirm";
import type { RunReadFailure } from "./use-workflow-run";
import { useWorkflowStates } from "./workflow-states";
import { useCanvasRecovery } from "./WorkflowRecovery";

const COULD_NOT: Record<RunReadFailure["of"], string> = {
  run: "Couldn’t read how the run is going",
  list: "Couldn’t read this workflow’s runs",
  after: "Couldn’t read the results of the run",
  cancel: "Couldn’t cancel the run",
};

/** Why nothing started, in the server's words where it gave any. */
function refusedText(refusal: RunRefusal, halted: "stale" | "ended" | null): string {
  if (halted === "ended") return "You can no longer edit this workflow.";
  if (halted === "stale") return "There is a newer version of this workflow. Reload it first.";
  // The server says that it failed, and a start that failed wrote nothing. A
  // refusal for another reason says nothing of the results: a run may be at
  // work on them.
  return refusal.code === "internal" ? `${refusal.message} The results are as they were.` : refusal.message;
}

/** The answer to a start was lost. Nothing here claims that nothing ran, and
 * nothing here starts a run: a look is the way to find out. */
function UnconfirmedStart({ look, onClose }: { look: () => Promise<unknown>; onClose: () => void }) {
  const [looks, setLooks] = useState(0);
  const [busy, setBusy] = useState(false);
  const title = "Couldn’t confirm that the run started";
  const text = looks === 0
    ? "It may be running. Look again before you start another."
    : "No run is going right now. The steps show their last results.";
  return (
    <>
      <StateNews of={`unconfirmed ${looks}`} urgent words={looks === 0 ? `${title}. ${text}` : text} />
      <StateCard tone="red" data-run-refusal="unconfirmed" title={title} text={text} onClose={onClose}
        actions={<Button busy={busy} keepsFocus onClick={() => {
          if (busy) return;
          setBusy(true);
          void look().finally(() => { setBusy(false); setLooks((n) => n + 1); });
        }}>Look again</Button>} />
    </>
  );
}

/** What went wrong with a run: it did not start, or it cannot be followed. A
 * run started in a node's panel is refused there. */
export function RunCards() {
  const { run: { refusal, dismiss, look, failure } } = useWorkflowStates();
  const { stale, document } = useCanvasRecovery();
  const unconfirmed = refusal?.code === "unconfirmed_start";
  const halted = stale && (refusal?.code === "stale_revision" || refusal?.code === "save_failed")
    ? document?.accessLost ? "ended" : "stale" : null;
  const refused = refusal && !unconfirmed ? refusedText(refusal, halted) : null;
  // The look for a start whose answer was lost reads this very list.
  const read = failure && !(unconfirmed && failure.of === "list") ? failure : null;
  const reason = read && (read.unanswered ? "The server did not answer. Check your connection, then try again." : read.message);
  return (
    <>
      <StateNews of={refused} urgent words={`The run didn’t start. ${refused}`} />
      {unconfirmed ? <UnconfirmedStart look={look} onClose={dismiss} /> : null}
      {refusal && refused ? (
        <StateCard tone="red" data-run-refusal={refusal.code} title="The run didn’t start" text={refused} onClose={dismiss}
          actions={refusal.retry ? <Button onClick={refusal.retry}>Try again</Button> : undefined} />
      ) : null}
      <StateNews of={read ? read.of : null} urgent words={read ? `${COULD_NOT[read.of]}. ${reason}` : ""} />
      {read ? (
        <StateCard tone="red" data-run-unreadable={read.of} title={COULD_NOT[read.of]} text={reason} actions={<Button onClick={read.retry}>Try again</Button>} />
      ) : null}
    </>
  );
}
