import type { ModelKnowledge } from "@/lib/assistant/model-knowledge";
import type { ModelChoice } from "./model-choice";
import { turnEnd, type TurnEnd } from "./turn-ending";
import type { AssistantContext } from "@/lib/assistant/context";
import type { AssistantEvent } from "@/lib/assistant/loop";
import type { PendingReceipt, RunReceipt } from "@/lib/assistant/runs";
import type { About } from "./ask-again";
import type { ActionDownload } from "./assistant-downloads";
import type { InsertOutcome } from "./ProposalBlock";
import { NO_REPLY, replyFailureWords, type PaneFailure } from "./assistant-words";
import { UNCERTAIN, entryFromAction, entryFromCall, entryFromConfirmation, entryFromResult, wordStoppedGate, type RecordEntry } from "./record-projection";

export type Status = { enabled: true; provider: string; model: string; stepBudget: number; autoCheck?: boolean;
  /** Every model a request may choose on this instance;
   * absent from an instance older than the picker, which is one model. */
  models?: ModelKnowledge[];
  /** Which key pays for this person, and whether the instance has one at all. */
  payer?: { kind: "own" | "instance"; provider: string; lastFour?: string; savedAt?: string };
  instanceKey?: boolean }
  | { enabled: false; reason: string; instanceKey?: boolean } | null;
/** Where a turn's request came from: the page, and for
 * /sql the exact draft the request carried, which Insert compares with. */
export type TurnOrigin = { page: "builder" | "workflow" } | { page: "sql"; draft: string };
export interface Turn {
  role: "user" | "assistant"; text: string; downloads?: ActionDownload[]; runId?: string;
  /** The turn's action record, kept under it after settlement and after
   * later turns; a settled decision's entry included. */
  entries?: RecordEntry[];
  origin?: TurnOrigin;
  /** How each SQL proposal, by its block's index in the reply, was inserted. */
  inserted?: Record<number, InsertOutcome>;
  /** The pane's own last word on a turn that did not simply come to its end. */
  note?: string;
  /** What broke, where something did. It stays with its turn until dismissed. */
  failure?: PaneFailure;
  /** What the question was about, where it may be asked again. */
  about?: About;
}
export function originOf(context: AssistantContext | undefined): TurnOrigin | undefined {
  if (!context) return undefined;
  return context.page === "sql" ? { page: "sql", draft: context.draft } : { page: context.page };
}
export interface LiveTurn {
  /** The submitted message, in the transcript from submission on (spec
   * item 3), and the run it was bound to once the reservation returned;
   * the settled turn carries both afterwards. */
  message?: string;
  origin?: TurnOrigin;
  /** The map the message was sent from, or null: the only page that shows
   * the turn while it waits for an answer. */
  mapId?: string | null;
  /** What the message was sent about, by the page that sent it. */
  about?: About;
  runId?: string;
  /** The model and effort this run is bound to: what the
   * picker reads while the run owns it, rather than the next message's
   * selection, which may already have moved on. A recovered run takes it
   * from its receipt; a run with none — one started before the picker, or
   * by a client that sent no choice — displays nothing of its own. */
  choice?: ModelChoice;
  text: string;
  /** The turn's record entries, in order. */
  actions: RecordEntry[];
  pending: PendingReceipt | null;
  /** What the stream said broke, should the record be gone by the time it is
   * read. Otherwise the record says it. */
  broke?: PaneFailure;
  segment?: { id: string; start: number };
}
export const emptyTurn = (): LiveTurn => ({ text: "", actions: [], pending: null });
export function receiveEvent(state: LiveTurn, event: AssistantEvent, runId: string): LiveTurn {
  if (event.type === "text_delta") {
    const continuing = state.segment?.id === event.messageId;
    const text = state.text + (!continuing && state.text ? "\n\n" : "");
    const segment = continuing ? state.segment : { id: event.messageId, start: text.length };
    return { ...state, segment, text: text + event.text };
  }
  if (event.type === "message") return { ...state, segment: undefined,
    text: event.messageId && state.segment?.id === event.messageId
      ? state.text.slice(0, state.segment.start) + event.text : state.text + (state.text ? "\n\n" : "") + event.text };
  if (event.type === "error") return { ...state, broke: { code: event.code, message: event.message, ...(event.detail ? { detail: event.detail } : {}) } };
  if (event.type === "confirm_required") return { ...state, pending: { ...event, runId } };
  if (event.type === "tool_call") return { ...state, actions: [...state.actions, entryFromCall(event)] };
  if (event.type === "tool_result") {
    const prior = state.actions.find((a) => a.id === event.id);
    const entry = entryFromResult(prior, event);
    // Where the observation will begin: the turn's text as it stands when
    // the check settles, the receipt's own rule.
    const settled = entry.observation ? { ...entry, observation: { ...entry.observation, at: state.text.length } } : entry;
    return { ...state, actions: [...state.actions.filter((a) => a.id !== event.id), settled] };
  }
  if (event.type === "observation") {
    return { ...state, actions: state.actions.map((a) => a.id === event.id && a.observation
      ? { ...a, observation: { ...(a.observation.at !== undefined ? { at: a.observation.at } : {}), state: event.state, ...(event.text !== undefined ? { text: event.text } : {}), ...(event.reason ? { reason: event.reason } : {}) } }
      : a) };
  }
  return state;
}
/** A receipt's entries: its actions in order, then the settled gates that
 * have no action of their own: the confirmations a newer message
 * superseded, and an approved or declined gate whose continuation
 * stopped before its call ran, so no action carries its call id. A gate
 * whose call did run is already among the actions with its decision, and
 * while the request goes on an approved call may simply not have started
 * yet: only a finished record says that it did not run. */
export function recoveredTurn(receipt: RunReceipt): LiveTurn {
  const ran = new Set(receipt.actions.map((action) => action.id));
  const finished = receipt.state !== "running" && receipt.state !== "awaiting_confirmation";
  const settled = (receipt.confirmations ?? [])
    .filter((record) => record.decision === "superseded" || !(record.callId && ran.has(record.callId)))
    .filter((record) => record.decision !== "approved" || finished)
    .flatMap((record) => { const entry = entryFromConfirmation(record, false, receipt.state === "failed"); return entry ? [entry] : []; });
  const requested = receipt.provenance?.requested;
  return { text: receipt.text, pending: receipt.pending ?? null,
    ...(requested ? { choice: { model: requested.model, effort: requested.effort } } : {}),
    actions: [...receipt.actions.map(entryFromAction), ...settled] };
}
export function completedTurns(runId: string, message: string, live: LiveTurn, origin?: TurnOrigin, end: TurnEnd & Pick<Turn, "about"> = {}): Turn[] {
  const downloads = live.actions.flatMap((a) => a.status === "succeeded" && a.download ? [a.download] : []);
  return [...(message ? [{ role: "user" as const, text: message, runId, ...(origin ? { origin } : {}) }] : []),
    { role: "assistant", text: live.text, runId, ...end, ...(downloads.length ? { downloads } : {}),
      ...(live.actions.length ? { entries: live.actions } : {}), ...(origin ? { origin } : {}) }];
}
/** The finished turn of a request that this tab ended from another place than
 * its own page, with the question that waited then. */
export function endedTurns(turn: { id: string; message: string; origin?: TurnOrigin }, receipt: RunReceipt, stoppedId: string): Turn[] {
  const read = recoveredTurn(receipt);
  return completedTurns(turn.id, turn.message, { ...read, actions: wordStoppedGate(read.actions, stoppedId) }, turn.origin, turnEnd(receipt, read.actions, true));
}
/** What the server no longer knows, and this tab did not approve either. It
 * speaks of the question that waited: what the request did before that stands. */
export const LOST_NOTE = "The server no longer holds this request. The action it last asked about was not done, unless you confirmed it in another tab.";
/** A waiting turn whose request the server has lost, by a restart or an
 * update: finished, with what this tab still holds of it. Only an approval
 * the server took and never reported on may have run. */
export function lostTurns(turn: { id: string; message: string; origin?: TurnOrigin }, live: LiveTurn, approved: boolean): Turn[] {
  return completedTurns(turn.id, turn.message, unfinished(live), turn.origin, { note: approved ? UNCERTAIN.message : LOST_NOTE });
}
/** The same for a request that was under way, with what this tab knows of its end. */
export function goneTurns(turn: { id: string; message: string; origin?: TurnOrigin }, live: LiveTurn, end: TurnEnd & Pick<Turn, "about">): Turn[] {
  return completedTurns(turn.id, turn.message, unfinished(live), turn.origin, end);
}
const unfinished = (live: LiveTurn): LiveTurn =>
  ({ ...live, actions: live.actions.map((entry) => entry.status === "running" ? { ...entry, status: "uncertain" as const, failure: UNCERTAIN } : entry) });

/** What stands for a finished reply without a word of its own. */
export const replyText = ({ text, note, failure }: Pick<Turn, "text" | "note" | "failure">) => text || (note || failure ? "" : NO_REPLY);
/** The conversation so far as the model reads it, with the pane's own words on
 * how a reply ended, but not what a provider said about its failure. */
export const historyOf = (turns: Turn[]) => turns.map((turn) => ({ role: turn.role,
  text: turn.role === "user" ? turn.text : [replyText(turn), turn.note, turn.failure && replyFailureWords(turn.failure).message].filter(Boolean).join("\n\n") }));

/**
 * Where the person's words are after a submission fails: a refusal can
 * arrive after the pane fell back, and the words are never lost either
 * way, only held in one place rather than two.
 *
 * A run reserved under this very message already put the message in the
 * transcript with its run, and the failure is reported beside it there.
 * With no run of its own — nothing reserved, or a reservation that belongs
 * to an older message — the provisional turn goes and the words return to
 * the draft, so a retry is the person's deliberate act rather than a
 * duplicate the pane sent.
 */
export function messageAfterFailure(active: { id: string; message: string } | null, message: string): "transcript" | "draft" {
  return active && active.message === message ? "transcript" : "draft";
}
