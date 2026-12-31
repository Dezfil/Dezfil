"use client";

import { useCallback, useState } from "react";
import type { RunAsk, RunPlan, WorkflowRunner } from "./use-workflow-run";

/**
 * The start flow's one owner, extracted from the workflow screen so the
 * project home shares the identical interaction rather than growing a
 * second path: plan, ask when wide or when the host wants the plan asked
 * about, start exactly what was confirmed; a refusal is said at the action
 * or in the dialog; a plan that changed mid-confirm re-plans with the
 * reason after the host re-reads.
 */

export interface RunFrom {
  id: string;
  label: string;
}

export interface RunRefusal {
  message: string;
  /** What refused it, in the API's code or this page's own. */
  code: string;
  retry: (() => void) | null;
  /** The node whose panel asked for the run, which says the refusal there. */
  from?: string;
}

/** The refusal of a start over a change that could not be saved. */
export const unsaved = (message: string): RunRefusal =>
  ({ code: "save_failed", message: `Couldn't save the change, so nothing started. ${message}`, retry: null });

export interface RunConfirmState {
  plan: RunPlan;
  from: RunFrom | null;
  notice: string | null;
}

/** What a start repeats of the plan it was confirmed on, so that it is that
 * run or none: the server compares the steps, and which of them do not run. */
const confirmed = (plan: RunPlan): RunAsk => ({
  members: plan.members,
  ...(plan.steps ? { stopped: plan.steps.filter((step) => !step.runs).map((step) => step.stepId) } : {}),
  preview: plan.preview,
  basis: plan.basis,
  ...(plan.editRevision ? { editRevision: plan.editRevision } : {}),
});

export function useRunConfirm(opts: {
  runner: Pick<WorkflowRunner, "plan" | "start">;
  /** The pre-plan guard; a sentence refuses, null proceeds. */
  guard?: () => string | null;
  /** Re-read before re-planning when the workflow changed mid-confirm,
   * so the dialog names what is there now. */
  onPlanChanged?: () => Promise<unknown>;
  /** Whether a plan of these nodes is asked about though it is not wide. */
  asks?: (members: string[]) => boolean;
}): {
  confirm: RunConfirmState | null;
  refusal: RunRefusal | null;
  confirming: boolean;
  askRun: (from: RunFrom | null) => Promise<void>;
  confirmRun: () => Promise<void>;
  closeConfirm: () => void;
  dismissRefusal: () => void;
} {
  const { runner, guard, onPlanChanged, asks } = opts;
  const [confirm, setConfirm] = useState<RunConfirmState | null>(null);
  const [refusal, setRefusal] = useState<RunRefusal | null>(null);
  const refuse = (from: RunFrom | null, why: RunRefusal) => setRefusal(from ? { ...why, from: from.id } : why);
  const [confirming, setConfirming] = useState(false);
  const dismissRefusal = useCallback(() => setRefusal(null), []);

  const askRun = async (from: RunFrom | null) => {
    setRefusal(null);
    const guarded = guard?.() ?? null;
    if (guarded !== null) {
      refuse(from, { message: guarded, code: "nothing_to_run", retry: null });
      return;
    }
    const plan = await runner.plan(from?.id, true);
    if ("refused" in plan) {
      refuse(from, { message: plan.refused, code: plan.code, retry: plan.retryable ? () => void askRun(from) : null });
      return;
    }
    if (!plan.wide && !asks?.(plan.members)) {
      const outcome = await runner.start({ fromStepId: from?.id, ...confirmed(plan) });
      if (outcome.kind === "refused")
        // The refusal and its Retry are this owner's: Retry asks again here.
        refuse(from, {
          message: outcome.message,
          code: outcome.code,
          retry: outcome.retryable ? () => void askRun(from) : null,
        });
      else if (outcome.kind === "save_failed") refuse(from, unsaved(outcome.message));
      return;
    }
    setConfirm({ plan, from, notice: null });
  };

  const confirmRun = async () => {
    if (!confirm) return;
    setRefusal(null);
    setConfirming(true);
    try { await startConfirmed(confirm); } finally { setConfirming(false); }
  };

  const startConfirmed = async (confirm: RunConfirmState) => {
    const outcome = await runner.start({ fromStepId: confirm.from?.id, ...confirmed(confirm.plan), heldBack: confirm.plan.heldBack });
    if (outcome.kind === "started") {
      setConfirm(null);
      return;
    }
    if (outcome.kind === "refused" && outcome.code === "plan_changed") {
      // The workflow changed in between: plan again, with the reason.
      await onPlanChanged?.();
      const again = await runner.plan(confirm.from?.id);
      if ("refused" in again) setConfirm({ ...confirm, notice: again.refused });
      else setConfirm({ ...confirm, plan: again, notice: outcome.message });
      return;
    }
    setConfirm(null);
    if (outcome.kind === "refused")
      refuse(confirm.from, {
        message: outcome.message,
        code: outcome.code,
        retry: outcome.retryable ? () => void confirmRun() : null,
      });
    else if (outcome.kind === "save_failed") refuse(confirm.from, unsaved(outcome.message));
  };

  return {
    confirm,
    refusal,
    confirming,
    askRun,
    confirmRun,
    closeConfirm: () => setConfirm(null),
    dismissRefusal,
  };
}
