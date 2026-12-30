import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { readApiFailure } from "../../api";
import { unexplainedAnswer } from "../../failure-copy";
import { PollAbandoned, pollUntilTerminal } from "./poll";
import { withoutReason, type RunPart, type RunTrouble } from "./run-end";

/** A request behind Run that brought no answer, or a refusal. */
export class RunError extends Error implements RunTrouble {
  constructor(readonly part: RunPart, readonly code: string | null, readonly words: string | null) {
    super(words ?? part);
  }
}

/** What an answer brings. Only the app's own refusal says that nothing came of
 * a request: a proxy can answer for a server that is still at work, and may
 * do it in the same form with a code of its own. */
export async function answer<T>(part: RunPart, asked: Promise<Response>): Promise<T> {
  let response: Response;
  try {
    response = await asked;
  } catch {
    throw new RunError(part, null, unexplainedAnswer(504));
  }
  if (!response.ok) {
    const { code, message, unread } = await readApiFailure(response);
    if (unread || !Object.hasOwn(ERROR_CATALOGUE, code)) throw new RunError(part, null, unexplainedAnswer(response.status));
    throw new RunError(part, code, message);
  }
  try {
    return (await response.json()) as T;
  } catch {
    // It broke off on the way.
    throw new RunError(part, null, unexplainedAnswer(504));
  }
}

/** The same, given up after a time, whether the line hangs or the request
 * still waits behind another of the editor's. It is never sent a second time. */
export async function answerWithin<T>(ms: number, part: RunPart, ask: (heard: AbortSignal) => Promise<Response>): Promise<T> {
  const late = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      late.abort();
      reject(new RunError(part, null, unexplainedAnswer(504)));
    }, ms);
  });
  try {
    return await Promise.race([answer<T>(part, ask(late.signal)), over]);
  } finally {
    clearTimeout(timer);
  }
}

/** How long a lost connection is waited for. */
const ASK_ON_MS = 60_000;
export const patience = { forMs: ASK_ON_MS, lost: (cause: unknown) => cause instanceof RunError && withoutReason(cause.code) };

/** A step in one run of its recipe, as everyone reads it who may read the
 * recipe. Its job is for whoever started it alone. */
export interface RunMember {
  stepId: string;
  state: string;
  jobId: string | null;
  stoppedBy: string | null;
  stoppedReason: string | null;
  attempt?: { state: string } | null;
}

/** The recipe's runs, newest first. */
export async function recipeRuns(part: RunPart, recipeId: string, signal?: AbortSignal): Promise<{ id: string; members: RunMember[] }[]> {
  const { runs } = await answer<{ runs: { id: string; members: RunMember[] }[] }>(
    part,
    fetch(`/api/recipes/${encodeURIComponent(recipeId)}/runs`, { cache: "no-store", signal }),
  );
  return runs;
}

/**
 * The job of a step whose start was not answered. `before` are the runs that
 * the recipe had by then; a new step has none.
 *
 * The recipe lists the run before the server begins to admit its job, names
 * the job once it has one, and drops the run again when it refuses it. So a
 * run without a job is waited for, one that was there and is gone was
 * refused, and only a list that never had it leaves the question open: the
 * request may still be on its way.
 */
export async function startedJob(recipeId: string, stepId: string, lost: RunError, withinMs: number, { signal, before }: { signal?: AbortSignal; before?: ReadonlySet<string> } = {}): Promise<string> {
  const began = Date.now();
  let seen = false;
  let member: RunMember | null = null;
  try {
    member = await pollUntilTerminal<RunMember | null>({
      read: async (heard) => {
        const runs = (await recipeRuns("follow", recipeId, heard)).filter((run) => !before?.has(run.id));
        const found = runs.flatMap((run) => run.members).find((each) => each.stepId === stepId) ?? null;
        seen ||= found !== null;
        return found;
      },
      done: (found) => (found ? found.jobId !== null || found.state !== "pending" : seen || Date.now() - began >= ASK_ON_MS),
      timeoutMs: withinMs,
      patience,
      signal,
    });
  } catch (cause) {
    if (cause instanceof PollAbandoned) throw lost;
    throw cause;
  }
  if (member?.jobId) return member.jobId;
  if (member) throw new RunError("run", member.stoppedBy, member.stoppedReason);
  throw seen ? new RunError("prepare", null, null) : lost;
}
