"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { editHeaders } from "@/lib/edit-basis";
import { saidOf, type Said } from "@/lib/query/plain-engine";
import { answerLimitMs } from "../builder/drawer/answer-limit";
import { pollUntilTerminal } from "../builder/drawer/poll";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { answerWithin, patience, recipeRuns, RunError, startedJob, type RunMember } from "../builder/drawer/run-answers";
import { useQueryLimitMs } from "../builder/QueryLimitProvider";
import { pause, waitAfter, whenShownAgain } from "../server-wait";
import { keepingStep } from "./table-origin";

const LOST = "The answer got lost, so it is not known whether this table was re-run.";
/** For reading the runs that the workflow had before. */
const RUNS_WITHIN_MS = 30_000;
/** Before the first look at a run that was just seen to go on. */
const LOOK_AFTER_MS = 700;

/** Starts the step that keeps a table. Null once it runs, else what is known
 * of why it does not. */
async function startAgain(recipe: RecipeSummary, stepId: string, withinMs: number, signal: AbortSignal): Promise<Said | null> {
  try {
    // Should the start's answer get lost, a run that is not among these is
    // the one it began. Where they cannot be read, nothing is started.
    const before = await recipeRuns("prepare", recipe.id, AbortSignal.timeout(RUNS_WITHIN_MS));
    try {
      const { run } = await answerWithin<{ run: { members: { jobId: string | null }[] } }>(withinMs, "start", (heard) =>
        fetch(`/api/recipes/${encodeURIComponent(recipe.id)}/steps/${encodeURIComponent(stepId)}/run`, {
          method: "POST",
          signal: heard,
          headers: recipe.editRevision ? editHeaders(recipe) : undefined,
        }));
      if (!run.members[0]?.jobId) throw new RunError("start", null, null);
    } catch (cause) {
      if (!(cause instanceof RunError) || cause.code !== null) throw cause;
      await startedJob(recipe.id, stepId, cause, withinMs, { signal, before: new Set(before.map((run) => run.id)) });
    }
    return null;
  } catch (cause) {
    // Not begun, by the app's own word or because its run is gone again.
    const refused = cause instanceof RunError && cause.part !== "follow" && (cause.code !== null || cause.part === "prepare");
    if (!refused) return { message: LOST, detail: null };
    if (!cause.words) return { message: "It was not re-run.", detail: null };
    const { message, detail } = saidOf(cause.words);
    return { message: `It was not re-run: ${message}`, detail };
  }
}

/** Waits for a run to end, or to be gone, and answers how it did. It is read
 * from the workflow's runs: who may open a table may not read the job behind
 * it. An answer that does not come is asked for less and less often. */
async function ended(recipeId: string, jobId: string, signal: AbortSignal): Promise<RunMember | null> {
  let tries = 0;
  for (;;) {
    try {
      return await pollUntilTerminal<RunMember | null>({
        read: async (heard) => (await recipeRuns("follow", recipeId, heard)).flatMap((run) => run.members).find((member) => member.jobId === jobId) ?? null,
        done: (member) => member === null || (member.state !== "pending" && member.state !== "running"),
        onReading: () => { tries = 0; },
        timeoutMs: Infinity,
        whileShown: true,
        patience: { ...patience, forMs: 0 },
        signal,
      });
    } catch (cause) {
      if (signal.aborted || !patience.lost(cause)) throw cause;
      tries += 1;
      await pause(waitAfter(tries), signal);
    }
  }
}

/** The re-run of a result in place, on its own page: one started here, and
 * one that was running when the page came. */
export function useRerun({ recipes, tableId, onSettled }: {
  recipes: RecipeSummary[] | null;
  tableId: string;
  /** A run began, ended, or may have: the page reads the table and the
   * workflows again. */
  onSettled: () => void;
}): { running: boolean; failure: Said | null; start: () => void } {
  const [starting, setStarting] = useState(false);
  /** What went wrong here, and the step's last run by then. */
  const [note, setNote] = useState<{ said: Said; attempt: string | null } | null>(null);
  // Until the workflows are read again they tell of the time before the run.
  const [before, setBefore] = useState<RecipeSummary[] | null>(null);
  const withinMs = answerLimitMs(useQueryLimitMs());
  const kept = keepingStep(recipes, tableId);
  const recipe = kept?.recipe, stepId = kept?.step.id;
  const attempt = kept?.step.latestAttempt?.id ?? null;
  // A later run says more than what went wrong before it.
  const failure = note !== null && note.attempt === attempt ? note.said : null;

  const recipeId = recipe?.id ?? null;
  const followed = starting ? null : kept?.runningJobId ?? null;
  useEffect(() => {
    if (recipeId === null || followed === null) return;
    const left = new AbortController();
    void (async () => {
      await pause(LOOK_AFTER_MS, left.signal);
      const member = await ended(recipeId, followed, left.signal).catch(() => null);
      if (left.signal.aborted) return;
      if (member?.attempt?.state === "cancelled") setNote({ said: { message: "The last run was cancelled.", detail: null }, attempt: followed });
      onSettled();
    })();
    return () => left.abort();
    // Read again and still running, it is followed further.
  }, [recipes, recipeId, followed, onSettled]);

  // Nobody knows, so every new look at the page asks the workflow again.
  const unknown = failure?.message === LOST;
  useEffect(() => {
    if (!unknown) return;
    const left = new AbortController();
    void whenShownAgain(left.signal).then(() => { if (!left.signal.aborted) onSettled(); });
    return () => left.abort();
  }, [recipes, unknown, onSettled]);

  const here = useRef<AbortController | null>(null);
  useEffect(() => () => here.current?.abort(), []);
  const start = useCallback(() => {
    if (!recipe || !stepId) return;
    const page = new AbortController();
    here.current = page;
    setStarting(true);
    setNote(null);
    void startAgain(recipe, stepId, withinMs, page.signal).then((why) => {
      if (page.signal.aborted) return;
      if (why !== null) setNote({ said: why, attempt });
      setBefore(recipes);
      setStarting(false);
      onSettled();
    });
  }, [recipe, stepId, attempt, recipes, withinMs, onSettled]);
  return { running: starting || (before !== null && before === recipes), failure, start };
}
