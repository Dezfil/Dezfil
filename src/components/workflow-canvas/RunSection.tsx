"use client";

import { Button } from "../ui/Button";
import { PlayIcon } from "../ui/icons";
import { nodeWord } from "../workflow-model";
import type { CanvasGraph, NodeMember } from "./graph";
import { downstreamOf } from "./node-panel-model";
import { useRunActions, useRunner } from "./run-context";
import { useRunsOffered } from "./view-only";
import styles from "./WorkflowCanvas.module.css";

/**
 * The panel's foot, in view however far the panel is scrolled. Run this
 * node (or Run again once it has produced a dataset) runs the node alone,
 * as its own run, asking nothing; Run from here, offered when other nodes
 * depend on it, says on hover how many come after it and asks first when it
 * carries more than the node. Neither is the page's first action, which is
 * Run all, so both are secondary. Why they are held, and a refusal in the
 * API's words with Retry where a retry can succeed, stand over them.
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
  const refusal = refusalFor(member.id);
  return (
    <section className={styles.inspFoot} aria-label="Run" data-run-section>
      {inFlight ? <p className={styles.help}>A run is in flight. Cancel it, or wait for it, to run again.</p> : null}
      {refusal ? (
        <p className={styles.problem} role="alert" data-run-refusal>
          {refusal.message}{" "}
          {refusal.retry ? (
            <Button variant="quiet" size="compact" onClick={refusal.retry}>
              Retry
            </Button>
          ) : null}
          <Button variant="quiet" size="compact" onClick={() => dismissRefusal(member.id)} aria-label="Dismiss">
            Dismiss
          </Button>
        </p>
      ) : null}
      <div className={styles.btnRow}>
        <Button variant="secondary" size="compact" disabled={inFlight || busy} onClick={() => runNode(member)} data-run-node>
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
          >
            <PlayIcon /> Run from here
          </Button>
        ) : null}
      </div>
    </section>
  );
}
