"use client";

import { useCallback, useEffect, useState } from "react";
import { editHeaders } from "@/lib/edit-basis";
import { readApiError } from "../api";
import { pollUntilTerminal } from "../builder/drawer/poll";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { keepingStep } from "./table-origin";

type Run = { state: string; error?: { message: string } };

const LOST = "The answer got lost, so it is not known whether this table was re-run.";

const ended = (jobId: string, signal?: AbortSignal) =>
  pollUntilTerminal<Run>({
    read: async () => {
      const response = await fetch(`/api/operations/runs/${encodeURIComponent(jobId)}`);
      if (!response.ok) throw new Error(await readApiError(response));
      return ((await response.json()) as { run: Run }).run;
    },
    done: (run) => run.state === "succeeded" || run.state === "failed" || run.state === "cancelled",
    signal,
  });

/** Starts the step that keeps a table; why the table was not replaced, or
 * null. */
async function rerunStep(recipe: RecipeSummary, stepId: string): Promise<string | null> {
  try {
    const accepted = await fetch(`/api/recipes/${encodeURIComponent(recipe.id)}/steps/${encodeURIComponent(stepId)}/run`, {
      method: "POST",
      headers: recipe.editRevision ? editHeaders(recipe) : undefined,
    });
    if (!accepted.ok) return `It was not re-run: ${await readApiError(accepted)}`;
    // A step's own run is one of the recipe's runs: its one member's
    // job is the attempt to follow.
    const { run } = (await accepted.json()) as { run: { members: { jobId: string | null }[] } };
    const jobId = run.members[0]?.jobId;
    if (!jobId) return LOST;
    const last = await ended(jobId);
    if (last.state === "succeeded") return null;
    return last.state === "cancelled" ? "The last run was cancelled." : `The last run failed: ${last.error?.message ?? "no reason was given."}`;
  } catch {
    return LOST;
  }
}

/** The re-run of a result in place, on its own page: one started here, and
 * one that was running when the page came. */
export function useRerun({ recipes, tableId, onSettled }: {
  recipes: RecipeSummary[] | null;
  tableId: string;
  /** The run may have replaced the table; the page reads it and the
   * workflows again. */
  onSettled: () => void;
}): { running: boolean; failure: string | null; start: () => void } {
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Until the workflows are read again they tell of the time before the run.
  const [before, setBefore] = useState<RecipeSummary[] | null>(null);
  const kept = keepingStep(recipes, tableId);
  const followed = running ? null : kept?.runningJobId ?? null;
  useEffect(() => {
    if (followed === null) return;
    const left = new AbortController();
    void ended(followed, left.signal).catch(() => null).then(() => {
      if (!left.signal.aborted) onSettled();
    });
    return () => left.abort();
  }, [followed, onSettled]);

  const recipe = kept?.recipe, stepId = kept?.step.id;
  const start = useCallback(() => {
    if (!recipe || !stepId) return;
    setRunning(true);
    setFailure(null);
    void rerunStep(recipe, stepId).then((why) => {
      setFailure(why);
      setBefore(recipes);
      setRunning(false);
      onSettled();
    });
  }, [recipe, stepId, recipes, onSettled]);
  return { running: running || (before !== null && before === recipes), failure, start };
}
