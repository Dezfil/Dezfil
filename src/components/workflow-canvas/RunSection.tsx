"use client";

import { offWhile } from "../document-states/waiting";
import { Button } from "../ui/Button";
import { PlayIcon } from "../ui/icons";
import { nodeWord } from "../workflow-model";
import type { CanvasGraph, NodeMember } from "./graph";
import { downstreamOf } from "./node-panel-model";
import { useRunActions, useRunner } from "./run-context";
import { useToldByHalt } from "./told-by-halt";
import { useWorkflowWaits } from "./use-later-workflow";
import { UNCONFIRMED, UNCONFIRMED_TITLE, useLookAgain } from "./use-look-again";
import type { RunRefusal } from "./use-run-confirm";
import { useRunsOffered } from "./view-only";
import { useWorkflowStates } from "./workflow-states";
import styles from "./WorkflowCanvas.module.css";

/**
 * The panel's foot, in view however far the panel is scrolled. Run this
 * node (or Run again once it has produced a dataset) runs the node alone,
 * as its own run, asking nothing; Run from here, offered when other nodes
 * depend on it, says on hover how many come after it and asks first when it
 * carries more than the node. Neither is the page's first action, which is
 * Run all, so both are secondary. Why they are held, and why a run asked
 * for here did not start, stand over them.
 */
export function RunSection({ member, graph }: { member: NodeMember; graph: CanvasGraph }) {
  // A Viewer runs nothing: the foot is not drawn.
  return useRunsOffered() ? <RunControls member={member} graph={graph} /> : null;
}

function RunControls({ member, graph }: { member: NodeMember; graph: CanvasGraph }) {
  const runner = useRunner();
  const { runFrom, refusalFor, runNode, dismissRefusal } = useRunActions();
  const after = downstreamOf(graph, member.id).length;
  const inFlight = runner.state.active !== null && runner.state.active.outcome === null;
  const busy = runner.state.phase === "starting" || runner.state.phase === "cancelling" || runner.state.phase === "settling";
  const refusal = refusalFor(member.id), told = useToldByHalt(refusal), waits = useWorkflowWaits();
  return (
    <section className={styles.inspFoot} aria-label="Run" data-run-section>
      {inFlight ? <p className={styles.help}>A run is in flight. Cancel it, or wait for it, to run again.</p> : null}
      {refusal && !told ? <Refused key={refusal.code} refusal={refusal} onDismiss={() => dismissRefusal(member.id)} /> : null}
      <div className={styles.btnRow}>
        <Button variant="secondary" size="compact" disabled={inFlight || busy} onClick={() => runNode(member)} data-run-node {...offWhile(waits)}>
          <PlayIcon /> {member.step.output ? "Run again" : "Run this node"}
        </Button>
        {after > 0 ? (
          <Button
            variant="secondary"
            size="compact"
            disabled={inFlight || busy}
            onClick={() => runFrom(member)}
            title={`Also runs the ${after} ${nodeWord(after)} after it.`}
            data-run-from
            {...offWhile(waits)}
          >
            <PlayIcon /> Run from here
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** The refusal in the API's words, with Try again where that can help. A
 * start whose answer was lost offers a look instead: it may be running. */
function Refused({ refusal, onDismiss }: { refusal: RunRefusal; onDismiss: () => void }) {
  const { run } = useWorkflowStates();
  const { looks, busy, text, again } = useLookAgain(run.look), waits = useWorkflowWaits();
  const lost = refusal.code === UNCONFIRMED;
  return (
    <div data-run-refusal={refusal.code}>
      <p className={styles.problem} role="alert">{!lost ? refusal.message : looks === 0 ? `${UNCONFIRMED_TITLE}. ${text}` : text}</p>
      <div className={styles.btnRow}>
        {lost ? <Button size="compact" busy={busy} keepsFocus onClick={again}>Look again</Button>
          : refusal.retry ? <Button size="compact" onClick={refusal.retry} {...offWhile(waits)}>Try again</Button> : null}
        <Button variant="quiet" size="compact" onClick={onDismiss}>Dismiss</Button>
      </div>
    </div>
  );
}
