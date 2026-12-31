"use client";

import { offWhile } from "../document-states/waiting";
import { Button } from "../ui/Button";
import { PlayIcon, XIcon } from "../ui/icons";
import { outcomeLine, settledCount } from "./run-overlay";
import { RUN_WAITS_FOR, useRunWaits } from "./run-waits";
import { useWorkflowWaits } from "./use-later-workflow";
import type { WorkflowRunner } from "./use-workflow-run";
import { useRunsOffered } from "./view-only";
import styles from "./WorkflowCanvas.module.css";

export const NOTHING_TO_RUN = "Nothing to run yet. Add a node first.";

/**
 * How the run is going, in words: they stand at the left end of the header's
 * buttons, so no button moves when they come, change or go. The outcome
 * stays until the next run. What went wrong stands on the canvas.
 */
export function RunWords({ runner }: { runner: WorkflowRunner }) {
  const { active, phase, ended } = runner.state;
  const inFlight = active !== null && active.outcome === null;
  const words = useRunWaits(runner) !== null ? (
    <span className={styles.runDock} data-run-dock="waiting">
      <span className={styles.spin} aria-hidden="true" />
      <span>{RUN_WAITS_FOR}</span>
    </span>
  ) : phase === "cancelling" ? (
    <span className={styles.runDock} data-run-dock="cancelling">Cancelling…</span>
  ) : inFlight ? (
    <span className={styles.runDock} data-run-dock="running">
      <span className={styles.spin} aria-hidden="true" />
      <span>Running · <b>{settledCount(active)} of {active.members.length}</b> done</span>
    </span>
  ) : phase === "settling" && active ? (
    <span className={styles.runDock} data-run-dock="settling">{outcomeLine(active)}</span>
  ) : ended ? (
    <span className={styles.runDock} data-run-dock="ended" data-outcome={ended.outcome ?? undefined}>{outcomeLine(ended)}</span>
  ) : null;
  // The live region stands before its words come, so they are read out.
  return <span role="status" data-run-words>{words}</span>;
}

/**
 * The primary action at the header's far right: *Run all* until a run is in
 * flight, *Cancel* while one is, or waits for a change that is slow to be
 * saved. The spinner stands where the icon was, and
 * both have one width, so the buttons beside it stay where they are. A
 * workflow that waits for a reload starts no run, and one under way can
 * still be cancelled.
 */
export function RunDock({ runner, onRunAll, empty = false }: {
  runner: WorkflowRunner;
  onRunAll: () => void;
  /** There is no step to run. */
  empty?: boolean;
}) {
  // A Viewer watches a run's progress and starts or stops none.
  const runs = useRunsOffered(), waits = useWorkflowWaits();
  const { active, phase } = runner.state;
  const inFlight = active !== null && active.outcome === null;
  const busy = phase === "starting" || phase === "cancelling" || !!runner.state.waits;
  const stands = useRunWaits(runner) !== null;
  return (
    <span className={styles.runChrome} data-run-chrome data-phase={phase}>
      {!runs ? null : inFlight || stands ? (
        <Button
          variant="danger"
          size="chrome"
          className={styles.runAction}
          onClick={() => (stands ? runner.letGo() : void runner.cancel())}
          busy={phase === "cancelling"}
          disabled={phase === "cancelling"}
          data-run-action="cancel"
        >
          {phase !== "cancelling" && <XIcon />} Cancel
        </Button>
      ) : (
        <Button
          variant="primary"
          size="chrome"
          className={styles.runAction}
          onClick={onRunAll}
          busy={phase === "starting"}
          disabled={busy || phase === "settling" || empty}
          title={empty ? NOTHING_TO_RUN : undefined}
          {...offWhile(waits)}
          data-run-action="run-all"
        >
          {phase !== "starting" && <PlayIcon />} Run all
        </Button>
      )}
    </span>
  );
}
