"use client";

import { useRef } from "react";
import { offWhile } from "../document-states/waiting";
import { Button } from "../ui/Button";
import { EngineWords } from "../ui/EngineWords";
import { PlayIcon } from "../ui/icons";
import { nodeWord } from "../workflow-model";
import type { CanvasGraph, NodeMember } from "./graph";
import { downstreamOf } from "./node-panel-model";
import { useRunActions, useRunner } from "./run-context";
import { RUN_WAITS, useRunWaits } from "./run-waits";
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
 * Run all, so both are secondary. Why they are held, what a run asked for
 * here waits for, and why one did not start, stand over them.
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
  const waiting = runner.state.waits ?? null, own = waiting === member.id, stands = useRunWaits(runner) === member.id;
  const busy = waiting !== null || runner.state.phase === "starting" || runner.state.phase === "cancelling" || runner.state.phase === "settling";
  const again = useRef<HTMLButtonElement>(null);
  const refusal = refusalFor(member.id), told = useToldByHalt(refusal), waits = useWorkflowWaits();
  return (
    <section className={styles.inspFoot} aria-label="Run" data-run-section>
      {inFlight ? <p className={styles.help}>A run is in flight. Cancel it, or wait for it, to run again.</p> : null}
      {refusal && !told ? <Refused key={refusal.code} refusal={refusal} onDismiss={() => dismissRefusal(member.id)} /> : null}
      {/* Always there, so that a screen reader hears the words when they come. */}
      <p className={styles.runWaits} role="status">{stands ? RUN_WAITS : null}</p>
      <div className={styles.btnRow}>
        <Button ref={again} variant="secondary" size="compact" busy={own} keepsFocus disabled={inFlight || (busy && !own)}
          onClick={() => { if (!own) runNode(member); }} data-run-node {...offWhile(waits)}>
          {own ? null : <PlayIcon />} {member.step.output ? "Run again" : "Run this node"}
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
        {/* The focus goes back to the button that asked for the run. */}
        {stands ? <Button variant="quiet" size="compact" onClick={() => { again.current?.focus(); runner.letGo(); }} data-run-let-go>Cancel</Button> : null}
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
      <div className={styles.problem} role="alert">{!lost ? <EngineWords text={refusal.message} /> : looks === 0 ? `${UNCONFIRMED_TITLE}. ${text}` : text}</div>
      <div className={styles.btnRow}>
        {lost ? <Button size="compact" busy={busy} keepsFocus onClick={again}>Look again</Button>
          : refusal.retry ? <Button size="compact" onClick={refusal.retry} {...offWhile(waits)}>Try again</Button> : null}
        <Button variant="quiet" size="compact" onClick={onDismiss}>Dismiss</Button>
      </div>
    </div>
  );
}
