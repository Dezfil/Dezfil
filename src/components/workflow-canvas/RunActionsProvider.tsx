"use client";

import { useMemo, useState } from "react";
import { RunActionsContext, type RunActions } from "./run-context";
import { unsaved, type RunRefusal } from "./use-run-confirm";
import type { WorkflowRunner } from "./use-workflow-run";
import { useWorkflowStates } from "./workflow-states";

const without = (all: Record<string, RunRefusal>, stepId: string) =>
  Object.fromEntries(Object.entries(all).filter(([k]) => k !== stepId));

/** The panel's run actions: a node's own run
 * started here with its refusal kept per node; a run from a node handed
 * to the screen, which asks first when it is wide, and whose refusal
 * comes back to the node it was asked from. A node says the refusal of what
 * was asked last: asking again, in either way, takes the older one away. */
export function RunActionsProvider({
  runner,
  onRunFrom,
  children,
}: {
  runner: WorkflowRunner;
  onRunFrom: (from: { id: string; label: string }) => void;
  children: React.ReactNode;
}) {
  const { run: { refusal: asked, dismiss } } = useWorkflowStates();
  const [refusals, setRefusals] = useState<Record<string, RunRefusal>>({});
  // A run under way answers whatever did not start before it.
  const active = runner.state.active?.id ?? null;
  const [answeredBy, setAnsweredBy] = useState(active);
  if (active !== answeredBy) {
    setAnsweredBy(active);
    if (active) setRefusals({});
  }
  const actions = useMemo<RunActions>(
    () => ({
      runNode: (m) => {
        // The refusal and its Retry are this owner's: Retry runs the node
        // again through here, so the notice follows the new answer.
        const attempt = () => {
          const refuse = (why: RunRefusal) => setRefusals((r) => ({ ...r, [m.step.id]: why }));
          setRefusals((r) => without(r, m.step.id));
          void runner.runNode(m.step.id).then((outcome) => {
            if (outcome.kind === "refused") refuse({ code: outcome.code, message: outcome.message, retry: outcome.retryable ? attempt : null });
            else if (outcome.kind === "save_failed") refuse(unsaved(outcome.message));
          });
        };
        if (asked?.from === m.step.id) dismiss();
        attempt();
      },
      runFrom: (m) => {
        setRefusals((r) => without(r, m.step.id));
        // The node as the canvas names it: its operation and its dataset.
        onRunFrom({ id: m.step.id, label: m.outputName ? `${m.label} · ${m.outputName}` : m.label });
      },
      refusalFor: (stepId) => refusals[stepId] ?? (asked?.from === stepId ? asked : null),
      dismissRefusal: (stepId) => {
        setRefusals((r) => without(r, stepId));
        if (asked?.from === stepId) dismiss();
      },
    }),
    [asked, dismiss, onRunFrom, refusals, runner],
  );
  return <RunActionsContext.Provider value={actions}>{children}</RunActionsContext.Provider>;
}
