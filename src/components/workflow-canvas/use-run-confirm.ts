"use client";

import { useCallback, useRef, useState } from "react";
import type { RunAsk, RunPlan, WorkflowRunner } from "./use-workflow-run";

/**
 * The start flow's one owner, extracted from the workflow screen so the
 * project home shares the identical interaction rather than growing a
 * second path: plan, ask when wide or when the host wants the plan asked
 * about, start exactly what was confirmed; a refusal is said at the action
 * or in the dialog; a plan that changed mid-confirm re-plans with the
 * reason after the host re-reads. While the page's last change is on its way
 * the confirmed run waits for it, and can be let go: then nothing starts.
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

/** What a run is refused with where it is the workflow that takes nothing
 * more: it has a newer version, is not there or is not this person's to run. */
export const OF_THE_WORKFLOW: ReadonlySet<string> = new Set(["stale_revision", "not_found", "forbidden"]);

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

const stoppedOf = (plan: RunPlan) => [...(plan.steps ?? []).filter((step) => !step.runs).map((step) => step.stepId), ...(plan.heldBack ?? [])];

/** Whether two plans run the same steps, in the same order. */
const sameRun = (one: RunPlan, other: RunPlan): boolean =>
  one.members.join() === other.members.join() && stoppedOf(one).join() === stoppedOf(other).join();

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
  /** Confirmed and not answered: `saving` until the page's last change is
   * stored, and the start can be let go; then `starting`. */
  confirming: "saving" | "starting" | null;
  askRun: (from: RunFrom | null) => Promise<void>;
  confirmRun: () => Promise<void>;
  closeConfirm: () => void;
  dismissRefusal: () => void;
} {
  const { runner, guard, onPlanChanged, asks } = opts;
  const [confirm, setConfirm] = useState<RunConfirmState | null>(null);
  const [refusal, setRefusal] = useState<RunRefusal | null>(null);
  const refuse = (from: RunFrom | null, why: RunRefusal) => setRefusal(from ? { ...why, from: from.id } : why);
  const [confirming, setConfirming] = useState<"saving" | "starting" | null>(null);
  const hold = useRef<AbortController | null>(null);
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
    const { signal } = (hold.current = new AbortController());
    // Whatever comes of it, the question is not left busy. One that was asked
    // and confirmed since has a hold of its own.
    try { await startConfirmed(confirm, signal); }
    finally { if (hold.current?.signal === signal) setConfirming(null); }
  };

  const startConfirmed = async (asked: RunConfirmState, signal: AbortSignal) => {
    for (let now = asked; ;) {
      setConfirming("saving");
      setConfirm((shown) => shown && { ...now, notice: null });
      const outcome = await runner.start(
        { fromStepId: now.from?.id, ...confirmed(now.plan), heldBack: now.plan.heldBack },
        { signal, sent: () => setConfirming("starting") },
      );
      if (signal.aborted) return;
      if (outcome.kind === "refused" && outcome.code === "plan_changed") {
        // The workflow changed in between: plan again, with the reason.
        await onPlanChanged?.();
        const again = await runner.plan(now.from?.id);
        if (signal.aborted) return;
        if ("refused" in again) {
          // No run of this workflow is left to ask about.
          const over = OF_THE_WORKFLOW.has(again.code);
          setConfirm(over ? null : { ...now, notice: again.refused });
          if (over) refuse(now.from, { message: again.refused, code: again.code, retry: null });
          return;
        }
        // What changed is what this page itself has saved, and the same steps
        // run: that is the run that was confirmed.
        if (!outcome.own || !sameRun(now.plan, again)) return setConfirm({ ...now, plan: again, notice: outcome.message });
        now = { ...now, plan: again };
        continue;
      }
      if (outcome.kind === "save_failed") return setConfirm({ ...now, notice: unsaved(outcome.message).message });
      setConfirm(null);
      if (outcome.kind === "refused")
        refuse(now.from, {
          message: outcome.message,
          code: outcome.code,
          retry: outcome.retryable ? () => void confirmRun() : null,
        });
      return;
    }
  };

  /** Not once the start is on its way: what it does is then the server's. */
  const closeConfirm = () => {
    if (confirming === "starting") return;
    hold.current?.abort();
    setConfirming(null);
    setConfirm(null);
  };

  return {
    confirm,
    refusal,
    confirming,
    askRun,
    confirmRun,
    closeConfirm,
    dismissRefusal,
  };
}
