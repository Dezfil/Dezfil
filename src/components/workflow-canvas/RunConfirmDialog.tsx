"use client";

import { listNames } from "../sharing/share-model";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { EngineWords } from "../ui/EngineWords";
import { ArrowRightIcon, PlayIcon } from "../ui/icons";
import { useStanding } from "../ui/use-standing";
import type { WorkflowStep } from "../workflow-model";
import { RUN_WAITS, WAITS_AFTER_MS } from "./run-waits";
import { useWorkflowWaits } from "./use-later-workflow";
import type { RunPlan } from "./use-workflow-run";
import { writtenDataset, type Whose } from "./whose-results";
import styles from "./WorkflowCanvas.module.css";

/**
 * The wide-run confirmation: one dialog naming the run, listing the nodes
 * in the order the API plans with the dataset each writes, saying which
 * were changed and run with the change, which are up to date and will run
 * again, and which cannot run and why, and offering Run N nodes or Cancel.
 * On somebody else's workflow it says that the results are one's own.
 * Confirming starts exactly these, in this order. While the page's last
 * change is still on its way it says that the run waits for it, and Cancel
 * lets the run go. What becomes of each is
 * the plan's word, which the run repeats, and never worked out here. The
 * rows arrive derived, so a host without the canvas graph (the project
 * home) shares the same dialog.
 */

export interface PlanRow {
  id: string;
  label: string;
  dataset: string;
  /** Up to date, and runs again all the same. */
  current: boolean;
  /** Has a change that waits, and runs with it. */
  changed: boolean;
  /** Why it does not run; null when it does. */
  stopped: string | null;
}

/** So long a save may take before the question speaks of it. */

/** A plan's rows: each member as its host names it, with the plan's word on it. */
export function planRows(plan: RunPlan, stepOf: (id: string) => WorkflowStep | undefined, labelOf: (step: WorkflowStep) => string, whose: Whose): PlanRow[] {
  const words = new Map(plan.steps?.map((planned) => [planned.stepId, planned]));
  const datasetOf = (step: WorkflowStep | undefined) => (step ? writtenDataset(step, whose) : "");
  return plan.members.map((id) => {
    const step = stepOf(id), planned = words.get(id);
    const runs = planned?.runs ?? true, changed = runs && (planned?.changed ?? false);
    const needs = !runs && planned?.stoppedBy ? stepOf(planned.stoppedBy) : undefined;
    return {
      id,
      label: step ? labelOf(step) : id,
      dataset: datasetOf(step),
      current: runs && !changed && (step?.conditions.includes("current") ?? false),
      changed,
      stopped: runs ? null : (planned?.stoppedReason ?? `It needs ${needs ? datasetOf(needs) || labelOf(needs) : "another node"}, which does not run.`),
    };
  });
}

const named = (rows: PlanRow[]) => listNames(rows.map((r) => r.label));

/** What a run of these does, in the head of the question. */
function headline(rows: PlanRow[]): string {
  const n = rows.filter((r) => r.stopped === null).length;
  const [changed, again, stopped] = [rows.filter((r) => r.changed), rows.filter((r) => r.current), rows.filter((r) => r.stopped !== null)];
  const one = (some: PlanRow[]) => some.length === 1;
  return [
    n === 1 ? "1 node runs." : `${n} nodes run in this order.`,
    changed.length ? `${named(changed)} ${one(changed) ? "was changed and runs" : "were changed and run"} with the change.` : "",
    again.length ? `${named(again)} ${one(again) ? "is" : "are"} up to date and ${one(again) ? "runs" : "run"} again.` : "",
    stopped.length ? `${named(stopped)} cannot run.` : "",
  ].filter(Boolean).join(" ");
}

export function RunConfirmDialog({
  plan,
  from,
  rows,
  notice,
  copiesOf = null,
  busy,
  saving = false,
  onConfirm,
  onClose,
}: {
  plan: RunPlan;
  /** The node a *Run from here* starts at; null for Run all. */
  from: string | null;
  rows: PlanRow[];
  /** A refusal to show above the plan: the workflow changed since. */
  notice: string | null;
  /** The first name of the workflow's owner where that is someone else,
   * whose results the run leaves alone. */
  copiesOf?: string | null;
  busy: boolean;
  /** Busy only with the page's own last change: nothing has started. */
  saving?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const n = rows.filter((r) => r.stopped === null).length;
  const title = from ? `Run from ${from}` : "Run all";
  // A workflow that waits for a reload saves nothing any more and runs
  // nothing. That is why, whatever the question had to say before.
  const waits = useWorkflowWaits(), why = waits ?? notice;
  const saves = useStanding(saving && waits === null, WAITS_AFTER_MS);
  return (
    <Dialog label={title} onClose={onClose} className={styles.confirm} data-run-confirm data-plan-kind={plan.kind}>
      <div className={styles.confirmHead}>
        <strong>{title}</strong>
        <small>{headline(rows)}</small>
      </div>
      {why ? (
        <div className={styles.problem} role="alert" data-plan-notice>
          <EngineWords text={why} />
        </div>
      ) : null}
      {/* Always there, so that a screen reader hears the words when they come. */}
      <p className={styles.planWaits} role="status">
        {saves ? RUN_WAITS : null}
      </p>
      <ol className={styles.planList} data-plan-list>
        {rows.map((r) => (
          <li key={r.id} data-current={r.current || undefined} data-changed={r.changed || undefined} data-plan-stopped={r.stopped !== null || undefined}>
            <b>{r.label}</b>
            <span className={styles.planArrow}><ArrowRightIcon /></span>
            <code>{r.dataset || "no name yet"}</code>
            {r.stopped !== null ? <div className={styles.planWhy}><EngineWords text={r.stopped} /></div> : null}
          </li>
        ))}
      </ol>
      {copiesOf ? (
        <p className={styles.planCopies} data-plan-copies>
          <b>The results are your own copies.</b> {copiesOf}’s stay as they are, and so do the maps that use them.
        </p>
      ) : null}
      <div className={styles.confirmFoot}>
        <Button variant="quiet" onClick={onClose} disabled={busy && !saving} data-cancel-run>
          Cancel
        </Button>
        <Button variant="primary" onClick={onConfirm} busy={busy} disabled={waits !== null} data-confirm-run>
          <PlayIcon /> Run {n} node{n === 1 ? "" : "s"}
        </Button>
      </div>
    </Dialog>
  );
}
