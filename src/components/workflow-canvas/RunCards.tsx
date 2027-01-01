"use client";

import { saidOf } from "@/lib/query/plain-engine";
import type { Halt } from "../document-states/halt";
import { haltWords, NEWER_VERSION } from "../document-states/halt-words";
import { offWhile } from "../document-states/waiting";
import { Button } from "../ui/Button";
import { TechnicalDetail } from "../ui/ErrorNote";
import { StateCard, StateNews } from "../ui/StateCard";
import { useToldByHalt } from "./told-by-halt";
import { useWorkflowWaits } from "./use-later-workflow";
import { UNCONFIRMED, UNCONFIRMED_TITLE, useLookAgain } from "./use-look-again";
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
function refusedText(refusal: RunRefusal, halted: Halt | null): string {
  if (halted?.kind === "changed") return NEWER_VERSION;
  if (halted) {
    const { title, way } = haltWords(halted, undefined, "workflow");
    return `${title}.${way === "here" ? " Reload the workflow first." : ""}`;
  }
  // The server says that it failed, and a start that failed wrote nothing. A
  // refusal for another reason says nothing of the results: a run may be at
  // work on them.
  return refusal.code === "internal" ? `${refusal.message} The results are as they were.` : refusal.message;
}

/** The answer to a start was lost. */
function UnconfirmedStart({ look, onClose }: { look: () => Promise<boolean>; onClose: () => void }) {
  const { looks, busy, text, again } = useLookAgain(look);
  return (
    <>
      <StateNews of={`unconfirmed ${looks}`} urgent words={looks === 0 ? `${UNCONFIRMED_TITLE}. ${text}` : text} />
      <StateCard tone="red" data-run-refusal="unconfirmed" title={UNCONFIRMED_TITLE} text={text} onClose={onClose}
        actions={<Button busy={busy} keepsFocus onClick={again}>Look again</Button>} />
    </>
  );
}

/** What went wrong with a run: it did not start, or it cannot be followed. A
 * run asked for in a node's panel is refused there, and one that a halted
 * workflow refused is told by the card about the workflow. */
export function RunCards() {
  const { run: { refusal: last, dismiss, look, failure } } = useWorkflowStates();
  const told = useToldByHalt(last), refusal = last?.from || told ? null : last;
  const { halt } = useCanvasRecovery(), waits = useWorkflowWaits();
  const unconfirmed = refusal?.code === UNCONFIRMED;
  const halted = refusal?.code === "stale_revision" || refusal?.code === "save_failed" ? halt : null;
  const said = refusal && !unconfirmed ? saidOf(refusedText(refusal, halted)) : null, refused = said?.message ?? null;
  // The look for a start whose answer was lost reads this very list, and says
  // so where the start was asked for: here, or in the node's panel.
  const read = failure && !(last?.code === UNCONFIRMED && failure.of === "list") ? failure : null;
  const reason = read && (read.unanswered ? "The server did not answer. Check your connection, then try again." : read.message);
  return (
    <>
      <StateNews of={refused} urgent words={`The run didn’t start. ${refused}`} />
      {unconfirmed ? <UnconfirmedStart look={look} onClose={dismiss} /> : null}
      {refusal && refused ? (
        <StateCard tone="red" data-run-refusal={refusal.code} title="The run didn’t start" text={refused} onClose={dismiss}
          actions={refusal.retry ? <Button onClick={refusal.retry} {...offWhile(waits)}>Try again</Button> : undefined}>
          {said?.detail ? <TechnicalDetail detail={said.detail} /> : null}
        </StateCard>
      ) : null}
      <StateNews of={read ? read.of : null} urgent words={read ? `${COULD_NOT[read.of]}. ${reason}` : ""} />
      {read ? (
        <StateCard tone="red" data-run-unreadable={read.of} title={COULD_NOT[read.of]} text={reason} actions={<Button onClick={read.retry}>Try again</Button>} />
      ) : null}
    </>
  );
}
