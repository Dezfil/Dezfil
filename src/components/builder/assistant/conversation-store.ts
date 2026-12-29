import type { RunSnapshot, RunState, WaitingAction } from "@/lib/assistant/runs";
import type { About } from "./ask-again";
import { emptyTurn, endedTurns, lostTurns, type LiveTurn, type Turn, type TurnOrigin } from "./assistant-turn-state";
import { note, type PaneFailure } from "./assistant-words";
import { readRemembered, writeRemembered } from "./waiting-memory";
import type { RememberedTurn } from "./waiting-turns";
import { onPrivateReset, privateStateOpen } from "../../auth/private-state";

/**
 * The conversation, as browser state retained across same-tab
 * navigation: one shared conversation across the builder, /sql and the
 * workflow canvas, held in this module for the tab's life and stored
 * nowhere else. A pane mounts on each page and reads it; navigation
 * departs an in-flight execution as requires, and the turn that was
 * departed and its recovery door are here for the next page's pane to
 * show. A turn that waits for an answer is not: it belongs to the map its
 * message was sent from, so any other page's pane lets go of it and stays
 * free. The "talking about" chips are the page's, not the conversation's.
 */

export interface ActiveTurn {
  id: string;
  message: string;
  origin?: TurnOrigin;
  /** The map the message was sent from, or null. */
  mapId?: string | null;
  /** What it was sent about. Not in the locator: after a reload nothing is
   * offered to be asked again. */
  about?: About;
}

export interface ConversationState {
  turns: Turn[];
  input: string;
  live: LiveTurn;
  busy: boolean;
  /** The flight in progress is an observational recovery read, not
   * execution: the ordinary controls stay. */
  reading: boolean;
  /** The status region's sentences for the current turn, in order (spec
   * item 3): filled from the event sequence and the receipt, started over
   * when a turn starts. */
  announcements: string[];
  recoveryId: string | null;
  /** The failure the pane shows, with its code. */
  error: PaneFailure | null;
  /** The person's waiting actions, on whatever map, as last read. */
  waiting: WaitingAction[];
  /** The first read of what waits on this map has failed. */
  waitingUnread: boolean;
  /** Why the last answer was not taken, in the turn it was meant for. It
   * outlives the read that follows, and goes with the next message or answer. */
  answerRefused: { runId: string; failure: PaneFailure } | null;
  /** How many requests, answers and reads have ended in this tab: after each,
   * what waits is read again. */
  settled: number;
}

const initial = (): ConversationState => ({ turns: [], input: "", live: emptyTurn(), busy: false, reading: false, announcements: [], recoveryId: null, error: null, waiting: [], waitingUnread: false, answerRefused: null, settled: 0 });

/** The reload locator: the active run's identity, its
 * originating message and its origin (the page, and on /sql the draft
 * the proposal's Insert compares against), held in the tab's session
 * storage from before dispatch until the run settles or becomes
 * unavailable. Bounded by what it holds: a submission is at most 128 KiB
 * and a context 64 KiB. Nothing is stored beyond the tab, and a closed
 * tab loses the turn, which is the working-state contract. */
export const LOCATOR_KEY = "dezfil.assistant.active";
type Locator = Pick<ActiveTurn, "id" | "message" | "origin" | "mapId">;
function readLocator(): Locator | null {
  if (!privateStateOpen()) return null;
  try {
    const raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(LOCATOR_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Locator;
    return typeof value?.id === "string" && typeof value.message === "string" ? value : null;
  } catch { return null; }
}
function writeLocator(value: Locator | null) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (value) sessionStorage.setItem(LOCATOR_KEY, JSON.stringify({ id: value.id, message: value.message, ...(value.origin ? { origin: value.origin } : {}), ...(value.mapId ? { mapId: value.mapId } : {}) }));
    else sessionStorage.removeItem(LOCATOR_KEY);
  } catch { /* A tab whose storage refuses keeps its memory-only state. */ }
}

/** A person has at most four waiting requests. The others are of requests that
 * ended somewhere else, for a map this tab may never open again: the oldest
 * goes, and with it only the line that would have said how it ended. */
const REMEMBERED = 8;
/** The states a request never leaves. */
const ENDED: ReadonlySet<RunState> = new Set<RunState>(["completed", "interrupted", "failed", "unavailable"]);

export class ConversationStore {
  private state: ConversationState = initial();
  private listeners = new Set<() => void>();
  private current: ActiveTurn | null = null;
  private known: readonly RememberedTurn[] = readRemembered();
  /** The map whose pane is mounted, or null on a page that is none. */
  here: string | null = null;
  /** True when this store started from a locator the tab kept: the page
   * was reloaded during a run, and the pane recovers it once on mount. */
  restored = false;
  constructor() {
    const locator = readLocator();
    if (locator) { this.current = { ...locator }; this.restored = true; }
  }
  /** The waiting turns this tab has shown or sent. The conversation's end
   * does not touch them; only their own does. */
  get remembered(): readonly RememberedTurn[] { return this.known; }
  remember(turn: RememberedTurn) { this.keep([...this.known.filter((known) => known.runId !== turn.runId), turn].slice(-REMEMBERED)); }
  /** An approval of this request's question is about to be sent, or its
   * refusal proves that it was never taken. The answer says whether an earlier
   * one was sent before, of which nothing is known: no later refusal speaks
   * for that one. */
  approving(runId: string, sent: boolean): boolean {
    const known = this.known.find((turn) => turn.runId === runId);
    if (known) this.remember({ runId, actionId: known.actionId, mapId: known.mapId, message: known.message, ...(sent ? { approved: true } : {}) });
    return known?.approved === true;
  }
  forget(runId: string) { if (this.known.some((turn) => turn.runId === runId)) this.keep(this.known.filter((turn) => turn.runId !== runId)); }
  private keep(turns: readonly RememberedTurn[]) {
    if (!privateStateOpen()) return;
    this.known = turns;
    writeRemembered(turns);
  }
  /** An action waits for an answer: it is listed, and its turn remembered. An
   * approval that was sent of the same question may still be on its way. */
  waits(action: WaitingAction) {
    if (action.mapId !== null) this.remember({ runId: action.runId, actionId: action.id, mapId: action.mapId, message: action.message,
      ...(this.known.some((turn) => turn.actionId === action.id && turn.approved) ? { approved: true } : {}) });
    this.set((s) => ({ waiting: s.waiting.some((known) => known.runId === action.runId)
      ? s.waiting.map((known) => known.runId === action.runId ? action : known) : [...s.waiting, action] }));
  }
  /** It waits no longer, by what this tab just did or read. */
  waitsNoLonger(runId: string) { this.set((s) => ({ waiting: s.waiting.filter((action) => action.runId !== runId) })); }
  /** Another page's note was to end it, and this is its record now, or null
   * where the server knows none. A turn this tab has shown is finished with an
   * ended or a lost request, whether or not its map is ever opened again. One
   * that goes on, because it was answered somewhere else, is its map's to read,
   * and one that asks again waits there. This page reads again what is left. */
  cancelled(action: Pick<WaitingAction, "id" | "runId">, record: RunSnapshot | null) {
    const { id, runId } = action, known = this.known.find((turn) => turn.runId === runId);
    if (known && (!record || ENDED.has(record.state))) {
      const over = record ? endedTurns(this.turnOf(runId), record, id) : lostTurns(this.turnOf(runId), emptyTurn(), known.approved === true);
      this.set((s) => ({ turns: [...s.turns.filter((turn) => turn.runId !== runId), ...over] }));
      this.forget(runId);
    }
    if (record?.pending) this.waits(record.pending); else this.waitsNoLonger(runId);
    this.set((s) => ({ settled: s.settled + 1 }));
  }
  /** What is known here of a request that is to be read, answered or ended. */
  turnOf(runId: string): ActiveTurn {
    if (this.current?.id === runId) return this.current;
    const { live } = this.state, known = this.known.find((turn) => turn.runId === runId);
    if (live.runId === runId) return { id: runId, message: live.message ?? known?.message ?? "", origin: live.origin, mapId: live.mapId ?? known?.mapId, ...(live.about ? { about: live.about } : {}) };
    return known ? { id: runId, message: known.message, origin: { page: "builder" }, mapId: known.mapId } : { id: runId, message: "" };
  }
  /** The request in flight or awaiting its outcome read. Assigning it
   * writes the locator before dispatch; clearing it clears the locator. */
  get active(): ActiveTurn | null { return this.current; }
  set active(value: ActiveTurn | null) {
    if (!privateStateOpen()) return;
    this.current = value;
    writeLocator(value);
  }
  /** The execution stream's controller: departure aborts it. */
  flight: AbortController | null = null;
  /** The pending action the pane's Stop ended, so
   * its settled entry is worded for a stopped request. */
  stoppedPending: string | null = null;
  /** The request a Stop was pressed for while its reply was still in flight,
   * or while its message or answer still stood in the document's queue: then
   * nothing is sent. Should the request turn out to wait for an answer, it is
   * ended as soon as that is read, whatever page is shown by then. */
  stopAfterFlight: string | null = null;
  /** The requests this tab has stopped, until their end is read: the record
   * says that one was interrupted, not by whom. With each, the actions that
   * ran as the Stop reached the server. */
  readonly stopped = new Map<string, ReadonlySet<string>>();
  stopping(runId: string) { if (!this.stopped.has(runId)) this.stopped.set(runId, new Set()); }
  /** The server's answer to the last Stop, or null where none came. */
  cancelling: Promise<RunSnapshot | null> | null = null;
  /** It answers a Stop as things stand at that moment. */
  cancelAnswered(record: RunSnapshot): RunSnapshot {
    const ran = record.state === "running" ? record.actions.filter((action) => action.status === "attempted").map((action) => action.id) : [];
    if (this.stopped.has(record.id)) this.stopped.set(record.id, new Set([...this.stopped.get(record.id)!, ...ran]));
    return record;
  }
  /** The failed reply whose question is being asked again: it comes back if
   * that question turns out never to have been taken. */
  replaced: Turn[] | null = null;
  /** The last press that can fail at once and leave Try again under the same
   * finger: on a card, or on Try again itself. */
  pressed = -Infinity;
  /** One submission, resolution or recovery at a time. */
  locked = false;
  hold() { this.locked = true; this.looks += 1; this.set({ busy: true }); }
  release() {
    this.locked = false;
    this.set((s) => ({ busy: false, reading: false, settled: s.settled + 1 }));
    this.letGo();
  }
  /** The last card this pane drew, and whether it came after another one. */
  private card: { id: string; follows: boolean } | null = null;
  cardFollows(actionId: string): boolean {
    if (this.card?.id !== actionId) this.card = { id: actionId, follows: this.card !== null };
    return this.card.follows;
  }
  /** Something new begins, a page or a message: the next card is the first. */
  noCardYet() { this.card = null; }
  /** The page has not read yet what waits on it. */
  opening = true;
  /** Looks at what waits are silent and hold nothing, so whatever starts
   * later, a newer look included, outdates the ones still under way. */
  private looks = 0;
  startLook(): number { return this.looks += 1; }
  isLatestLook(look: number): boolean { return look === this.looks && !this.locked; }
  /** A page's pane has mounted. The last page's stream ends with it, and what
   * waits on another map leaves the view. */
  arrive(mapId: string | null) {
    this.here = mapId;
    this.opening = true;
    this.noCardYet();
    this.looks += 1;
    this.set({ waitingUnread: false });
    this.flight?.abort();
    this.letGo();
  }
  /** A turn that waits, or waited, on another map is not this page's to show:
   * its own map reads it again. One still in flight keeps its hold until the
   * flight ends. */
  private letGo() {
    const { live, recoveryId } = this.state;
    const runId = live.runId ?? recoveryId ?? this.current?.id;
    const known = this.known.find((turn) => turn.runId === runId);
    if (!known && !live.pending) return;
    if ((known ? known.mapId : live.mapId ?? null) === this.here) return;
    this.set((s) => ({ live: emptyTurn(), recoveryId: null, announcements: [], error: null, answerRefused: s.answerRefused?.runId === runId ? null : s.answerRefused }));
    if (!this.locked) this.active = null;
  }

  get = (): ConversationState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  /** The message was never taken. Its words go back to the box, or, asked
   * again, its failed reply back to its place: the box may hold other words by
   * then. */
  giveBack(message: string) {
    const failed = this.replaced;
    this.replaced = null;
    this.set((s) => ({ live: emptyTurn(), ...(failed ? { turns: [...s.turns, ...failed] } : { input: message }) }));
  }
  /** Add sentences to the status region's list. */
  announce(...sentences: string[]) {
    if (sentences.length) this.set((s) => ({ announcements: [...s.announcements, ...sentences] }));
  }
  /** A line of the pane's own where nothing broke: grey, and said once. */
  say(message: string) {
    if (this.state.error?.message !== message) this.announce(message);
    this.set({ error: { ...note(message), quiet: true } });
  }
  set(patch: Partial<ConversationState> | ((state: ConversationState) => Partial<ConversationState>)) {
    if (!privateStateOpen()) return;
    const next = typeof patch === "function" ? patch(this.state) : patch;
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
  /**
   * End the conversation: the turns with the record entries they retain,
   * the live turn and the draft all go, and the next message composes its
   * history from an empty settled list, so the model sees nothing of what
   * came before.
   *
   * It touches nothing the server holds and dispatches nothing: the
   * control is offered only where no run is outstanding on this page, so
   * there is never anything here to cancel or abandon, and what waits on
   * another map goes on waiting there. The pane's own remembered model and
   * effort are not the conversation's and are left alone.
   */
  clear() {
    this.replaced = null;
    this.set({ turns: [], live: emptyTurn(), input: "", announcements: [], error: null, answerRefused: null });
  }
  reset() {
    this.flight?.abort();
    this.state = initial();
    this.current = null; writeLocator(null); this.known = []; writeRemembered([]); this.restored = false; this.flight = null; this.locked = false; this.stoppedPending = null; this.stopAfterFlight = null; this.stopped.clear(); this.cancelling = null; this.replaced = null; this.pressed = -Infinity;
    for (const listener of this.listeners) listener();
  }
  resetForTests() { this.reset(); this.here = null; }
}

/** The tab's one conversation. */
export const conversation = new ConversationStore();
onPrivateReset(() => conversation.reset());
