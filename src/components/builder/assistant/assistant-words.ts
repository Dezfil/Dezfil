import { ASSISTANT_ACCOUNT_CAPACITY } from "@/lib/api/error-catalogue";

/**
 * The pane's words for a failure. Every assistant failure path carries
 * a structured code with its text to the pane; the boundary words it
 * for a person here. Only the assistant's own lifecycle codes are
 * reworded, since their catalogue texts address a client (a method, a
 * path, a status); a product error, a SQL error and a provider's own
 * text pass through with their numbers and identifiers intact, and the
 * API's texts are never changed. The pane's own notes carry the code
 * `pane` and pass through.
 */
export interface PaneFailure { code: string; message: string; detail?: string }

const CAPACITY = "The assistant is at capacity: eight requests are open on this instance.";
const ACCOUNT_CAPACITY = "You have four requests open, the most one person may.";

const WORDS: Record<string, string> = {
  assistant_reservation_required: "The message could not be started. Send it again.",
  assistant_run_unavailable: "This request is no longer available. It will not be repeated.",
  assistant_run_conflict: "This request was already sent with different content. Send a new message.",
  assistant_run_state: "This request is not in a state that allows that. Check its outcome first.",
  assistant_submission_too_large: "The message and its context are too large to send. Shorten the message.",
  assistant_recovery_limit: "The request stopped before its record could outgrow what can be recovered. Send a shorter request.",
  // Another tab may have confirmed it before the server lost it: what became
  // of the action is for the turn's own line to say, once that is known.
  pending_unknown: "This confirmation is no longer available.",
  pending_resolved: "This action was already answered. It will not run again.",
  pending_superseded: "This request was stopped, so the action was not done.",
  assistant_reservation_limit: "Two of your messages have not started yet. Wait a few minutes, then send again.",
};

/** Somebody was first: the answer was refused, and the person is told why in
 * the turn it was meant for. */
export const answeredElsewhere = (code: string) => code === "pending_resolved" || code === "pending_superseded";

/** Which key pays, where there are two it could be. An instance with none says
 * nothing: the person's own key is the only one there is. */
export function payerWords(status: { instanceKey?: boolean; payer?: { kind: "own" | "instance" } }): string | null {
  if (!status.instanceKey || !status.payer) return null;
  return status.payer.kind === "own" ? "your key" : "instance key";
}

export function failureWords(failure: PaneFailure): string {
  // What to do about it depends on what waits: LimitNote.tsx.
  if (failure.code === "assistant_capacity") return failure.message === ASSISTANT_ACCOUNT_CAPACITY ? ACCOUNT_CAPACITY : CAPACITY;
  if (failure.code === "internal" && /^Request failed \(\d{3}\)$/.test(failure.message)) return "Something went wrong on the instance. Try again.";
  return WORDS[failure.code] ?? failure.message;
}
