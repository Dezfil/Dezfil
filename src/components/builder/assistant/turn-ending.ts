import type { RunReceipt } from "@/lib/assistant/runs";
import { INTERRUPTED_REPLY, NO_LONGER_THERE, STOPPED_REPLY, TRIMMED, WHAT_STAYS, note, type PaneFailure } from "./assistant-words";
import type { RecordEntry } from "./record-projection";

/**
 * How a reply ended, where it did not simply come to its end: a grey line for
 * what the person did themselves and for what this page can't explain, and a
 * failure only for what broke. The record alone doesn't say who stopped a
 * request, so the tab remembers which ones it stopped. Pure.
 */
export interface TurnEnd {
  note?: string;
  failure?: PaneFailure;
}

/** The grey line. Only a change that is known to have run is said to stay:
 * one whose end is not known has a red line of its own above this one. */
export function endedNote(stopped: boolean, entries: Pick<RecordEntry, "changed">[]): string {
  return [stopped ? STOPPED_REPLY : INTERRUPTED_REPLY, ...(entries.some((entry) => entry.changed) ? [WHAT_STAYS] : [])].join(" ");
}

export function turnEnd(receipt: Pick<RunReceipt, "state" | "error" | "incomplete">, entries: Pick<RecordEntry, "changed">[], stopped: boolean): TurnEnd {
  const failure = receipt.error ?? (receipt.state === "unavailable" ? note(NO_LONGER_THERE) : receipt.state === "failed" ? { code: "internal", message: "" } : undefined);
  const line = [receipt.state === "interrupted" && !failure ? endedNote(stopped, entries) : "", receipt.incomplete ? TRIMMED : ""].filter(Boolean).join(" ");
  return { ...(line ? { note: line } : {}), ...(failure ? { failure } : {}) };
}
