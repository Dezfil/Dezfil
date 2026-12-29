"use client";
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DocumentEditorContext } from "../../document-editor-context";
import type { AssistantContext } from "@/lib/assistant/context";
import type { AssistantEvent } from "@/lib/assistant/loop";
import type { RunSnapshot } from "@/lib/assistant/runs";
import { readApiFailure } from "../../api";
import { aboutOf, askAgain } from "./ask-again";
import { NOT_STARTED, answeredElsewhere, type PaneFailure } from "./assistant-words";
import { emptyTurn, historyOf, messageAfterFailure, originOf, receiveEvent, type LiveTurn, type Status, type Turn } from "./assistant-turn-state";
import { conversation } from "./conversation-store";
import { boundFor, choicePayload, reconcile } from "./model-choice";
import { modelChoice } from "./model-choice-store";
import { failed, json, RequestError, runPath, unanswered } from "./assistant-transport";
import { isSecondPress } from "./second-press";
import type { PageFacts } from "./talking-about";
import { useAssistantRecovery } from "./use-assistant-recovery";
import { useWaitingTurns } from "./use-waiting-turns";
import type { InsertOutcome } from "./ProposalBlock";
import { turnPhase } from "./turn-phase";
import { CONTINUING, TURN_STARTED, eventAnnouncements } from "./turn-announcements";

/** Transport ownership, recovery and transcript state, over the tab's one
 * conversation: the transcript, the live turn, the recovery door and the pending
 * confirmation live in the store and survive same-tab navigation; a mounted pane
 * reads them. Dismissal does not unmount this hook; actual page departure aborts
 * its owned execution request, and the outcome read that follows lands in the
 * store for the next page's pane. Recovery is the recovery hook's
 * (use-assistant-recovery.ts), composed here: it only reads the documented API
 * and never repeats a message or approval. Stop is two documented operations
 * behind one control: cancellation while the turn executes, and the pending-turn
 * abandonment while a card waits, which settles the run with the parked action
 * not done; the person then writes a new message. The pane no longer sends while
 * a card waits, so supersession stays the API's for headless clients. */
export function useAssistantTurn(context: AssistantContext | undefined, onMutate: () => void, facts?: PageFacts) {
  const editor = useContext(DocumentEditorContext);
  const refreshAfterRecovery = useCallback(() => { if (!editor) onMutate(); }, [editor, onMutate]);
  const store = conversation;
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const { turns, input, live, busy, reading, announcements, recoveryId, error, waitingUnread, answerRefused, settled } = state;
  // The map this page is. Only a map's assistant can ask before it acts.
  const here = context?.page === "builder" ? context.mapId : null;
  // The pane's phase: execution and a parked card wear the running
  // controls, a recovery read the ordinary ones.
  const phase = turnPhase({ busy, reading, pending: live.pending });
  const [status, setStatus] = useState<Status>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [statusAttempt, setStatusAttempt] = useState(1);
  const setInput = useCallback((value: string) => store.set({ input: value }), [store]);
  const setError = useCallback((value: PaneFailure | null) => store.set({ error: value }), [store]);
  const replace = useCallback((value: LiveTurn) => store.set({ live: value }), [store]);
  // Reads can come back out of order, and only the latest one asked says who pays.
  const latestStatusRead = useRef(0);
  const readStatus = useCallback((onFailure: () => void) => {
    const read = ++latestStatusRead.current;
    void json<Exclude<Status, null>>("/api/assistant").then((value) => {
      if (read === latestStatusRead.current) { setStatus(value); setStatusFailed(false); }
    }).catch(() => { if (read === latestStatusRead.current) onFailure(); });
  }, []);
  useEffect(() => {
    readStatus(() => setStatusFailed(true));
    return () => { latestStatusRead.current += 1; };
  }, [readStatus, statusAttempt]);
  // A key saved or removed in another tab changes who pays for the next turn.
  // Where a status already stands, a failed read leaves it standing.
  useEffect(() => {
    const reread = () => readStatus(() => { if (status === null) setStatusFailed(true); });
    window.addEventListener("focus", reread);
    return () => window.removeEventListener("focus", reread);
  }, [readStatus, status]);

  const { applyReceipt, lose, readOutcome, recover: recoverUnordered } = useAssistantRecovery({ recoveryId, onMutate: refreshAfterRecovery, replace });
  const recover = useCallback((id?: string) => {
    const work = () => recoverUnordered(id);
    return editor ? editor.turn(work) : work();
  }, [editor, recoverUnordered]);
  /** Read through a ref by the mount effect, whose dependencies stay the
   * mount's: re-running it would abort the flight it cleans up. */
  const recoverRef = useRef(recover);
  recoverRef.current = recover;

  // What waits on this map: the pane finds it by itself.
  useWaitingTurns({
    here, settled, input,
    putOnView: (receipt) => { store.active = store.turnOf(receipt.id); void applyReceipt(receipt, { silent: true }); },
    unknown: (runId) => { lose(runId, { silent: true }); },
    // The document's own queue adopts the change before any later edit.
    refresh: () => { if (editor) void editor.turn(async () => {}).catch(() => {}); else onMutate(); },
  });

  useEffect(() => {
    // A reload during a run: the tab kept the locator, so the pane
    // recovers the turn once, through the documented read alone; nothing
    // is dispatched and no message is repeated.
    if (store.restored && store.active && !store.locked) {
      store.restored = false;
      void recoverRef.current(store.active.id);
    }
    // Page departure (never dismissal: the pane stays mounted while
    // closed) aborts the execution stream; the outcome read that follows
    // records in the store, so the next page shows what was departed.
    return () => { store.flight?.abort(); };
  }, [store]);

  const streamUnordered = useCallback(async (payload: Record<string, unknown>, fresh: boolean) => {
    const current = store.active!;
    store.set({ recoveryId: current.id });
    const controller = new AbortController(); store.flight = controller;
    /** Why the route itself refused this, for the read below to place. */
    let reported: PaneFailure | null = null;
    /** The person's answer was sent, and nothing has said yet that it came. */
    let answering = false;
    try {
      // The document's queue may have held this back until now, and a Stop
      // pressed meanwhile means that it is not sent at all.
      if (store.stopAfterFlight === current.id) throw new DOMException("The request was stopped before it was sent.", "AbortError");
      const approves = (payload.resolution as { approved?: boolean } | undefined)?.approved === true;
      const again = approves && store.approving(current.id, true);
      answering = payload.resolution !== undefined;
      // From here on it waits no longer. Until then a Stop finds it, and ends it.
      if (answering) store.waitsNoLonger(current.id);
      const response = await fetch("/api/assistant/messages", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(payload), signal: controller.signal,
      }).catch(unanswered);
      if (!response.ok) {
        const failure = await readApiFailure(response);
        if (failure.code === "stale_revision") editor?.sequence.halt();
        // Refused before anything took it. That it was answered already does
        // not say by whom.
        if (approves && !again && response.status < 500 && !answeredElsewhere(failure.code)) store.approving(current.id, false);
        if (response.status < 500) answering = false;
        const refused = { code: failure.code, message: failure.message };
        if (payload.resolution && answeredElsewhere(failure.code)) store.set({ answerRefused: { runId: current.id, failure: refused } });
        else {
          reported = refused;
          // The card stands until its record is read, so the reason stands with it.
          if (payload.resolution) store.set({ error: refused });
        }
        throw new RequestError(failure.code, failure.message, response.status);
      }
      // The provisional message stays where it was sent; the turn's own
      // text, actions and card start empty. The pair this submission bound
      // stays with it, so the run keeps it from the moment it starts and
      // not only from the receipt that settles it (PR).
      if (fresh) replace({ ...emptyTurn(), message: current.message, origin: current.origin, mapId: current.mapId, about: current.about, runId: current.id,
        ...(store.get().live.choice ? { choice: store.get().live.choice } : {}) });
      else replace({ ...store.get().live, pending: null });
      answering = false;
      if (response.headers.get("content-type")?.includes("application/json")) {
        await applyReceipt(await response.json());
        return;
      }
      if (!response.body) throw new Error("The assistant response was empty.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder(); let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary: number;
        while ((boundary = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, boundary).trim(); buffer = buffer.slice(boundary + 1);
          if (!line) continue;
          const event = JSON.parse(line) as AssistantEvent;
          if ((event.type === "error" && event.code === "stale_revision") ||
              (event.type === "tool_result" && (event.body as { error?: { code?: string } } | null)?.error?.code === "stale_revision")) editor?.sequence.halt();
          const next = receiveEvent(store.get().live, event, current.id);
          replace(next);
          // Known from here on, also when the read that follows fails.
          if (next.pending && event.type === "confirm_required") store.waits({ ...next.pending, mapId: current.mapId ?? null, message: current.message });
          // The region hears each event as it is applied, whatever the render cadence.
          store.announce(...eventAnnouncements(next, event));
        }
      }
    } catch {
      // The action may have run. Its card comes back only when the record says
      // that it waits still, never for a second press in the dark.
      if (answering) replace({ ...store.get().live, pending: null });
    } finally {
      if (store.flight === controller) store.flight = null;
    }
    // A closed stream does not prove completion. Always reconcile with the
    // server-owned receipt, including a stream lost before its first event.
    // What broke is the receipt's to say, once and in its own turn.
    try { await readOutcome(current.id, { reported, cut: controller.signal.aborted }); }
    catch (e) { store.set({ error: reported ?? failed(e, "Check the request outcome to recover this turn.") }); }
  }, [applyReceipt, readOutcome, replace, store, editor]);

  /** The flight's end, read through a ref: it is defined with Stop below. */
  const afterFlightRef = useRef<() => void>(() => store.release());
  const stream = useCallback(async (payload: Record<string, unknown>, fresh: boolean) => {
    let settled: ReturnType<typeof store.get> | undefined;
    const work = async () => {
      try { await streamUnordered(payload, fresh); }
      finally {
        // The receipt owns the conversation's end. Document adoption still
        // holds the editor queue, but must not keep Clear or the composer inert.
        afterFlightRef.current();
        settled = store.get();
      }
    };
    try { await (editor ? editor.turn(work) : work()); }
    catch (e) {
      // A later editor failure cannot restore a cleared conversation or
      // overwrite a new turn.
      if (!settled || store.get() === settled) store.set({ error: failed(e,
        settled ? "The updated document couldn't be read." : "The request couldn't be reserved.") });
    } finally {
      // The editor may refuse queued work before invoking it. Otherwise the
      // flight already ended; ending it twice could unlock a newer turn.
      if (!settled) {
        const { active } = store;
        if (fresh && active) {
          // Never sent: the words go back, before a card that waits here
          // takes their place in the transcript, and their request's place is
          // free again.
          store.giveBack(active.message); store.active = null;
          void json(runPath(active.id), { method: "DELETE" }).catch(() => {});
        }
        afterFlightRef.current();
      }
    }
  }, [editor, streamUnordered, store]);
  /** Send a message about `subject`: the page as it is, or, where a failed
   * question is asked again, what that one was about. */
  const send = useCallback(async (message: string, subject: AssistantContext | undefined) => {
    store.hold(); store.noCardYet(); store.set({ error: null, answerRefused: null, announcements: [TURN_STARTED] });
    const origin = originOf(subject), about = aboutOf(subject, facts);
    // The message enters the transcript at once, while the reservation is
    // still out; the draft clears with it. History is composed from the
    // settled list alone, so the message reaches the model once, as the
    // request's own message. The pair this message binds, read once at
    // submission so a pick made while the turn runs belongs to the next
    // message. Read against the status actually held, so a pair the
    // instance no longer offers falls back here exactly as it does on the
    // chip. Read against the instance this pane actually knows of, so a
    // pair it cannot show — no list, one model, or no status read —
    // neither travels nor binds.
    const instanceModel = status?.enabled ? status.model : undefined;
    const offered = status?.enabled ? status.models ?? [] : [];
    const remembered = reconcile(offered, modelChoice.get(), instanceModel);
    const bound = boundFor(remembered, instanceModel);
    replace({ ...emptyTurn(), message, origin, mapId: here, about, ...(bound ? { choice: bound } : {}) });
    const reserving = new AbortController(); store.flight = reserving;
    let handedOff = false;
    try {
      const reservation = await json<RunSnapshot>("/api/assistant/runs", { method: "POST", signal: reserving.signal });
      store.active = { id: reservation.id, message, origin, mapId: here, about };
      replace({ ...store.get().live, runId: reservation.id });
      const history = historyOf(store.get().turns);
      handedOff = true;
      await stream({ runId: reservation.id, message, history, ...(subject ? { context: subject } : {}), ...choicePayload(remembered) }, true);
    } catch (e) {
      // No run was reserved: the provisional message goes back to where it
      // came from, so the words stand in one place and a retry is deliberate.
      if (messageAfterFailure(store.active, message) === "draft") store.giveBack(message);
      // Stopped, or the page left: a browser has words of its own for that.
      if (reserving.signal.aborted) store.say(NOT_STARTED); else store.set({ error: failed(e, "The request couldn't be reserved.") });
    }
    finally { if (store.flight === reserving) store.flight = null; if (!handedOff) afterFlightRef.current(); }
  }, [facts, here, replace, status, store, stream]);
  /** Send these words as the person's message; the input's are the
   * default, an entry chip's the other way in. */
  const submitText = useCallback(async (text: string) => {
    const message = text.trim();
    // A parked turn takes no message (the field ruling): Stop first.
    if (!message || store.locked || store.get().recoveryId || store.get().live.pending) return;
    store.replaced = null; store.set({ input: "" });
    await send(message, context);
  }, [context, send, store]);
  const offered = askAgain(state, context, facts) !== null;
  /** Ask the failed question again, in its reply's place. Decided afresh at
   * the press, from what is true then, and the reply leaves the conversation
   * before the history is composed, so the question is in neither twice. What
   * stands in the box is not touched. */
  const tryAgain = useCallback(async () => {
    const again = store.locked || isSecondPress() ? null : askAgain(store.get(), context, facts);
    if (!again) return;
    store.pressed = performance.now();
    store.replaced = again.failed; store.set({ turns: again.rest });
    await send(again.message, again.context);
  }, [context, facts, send, store]);
  const submit = useCallback(() => submitText(input), [input, submitText]);
  /** A press answers the question it was made on: if another one stands there
   * by now, nothing is sent. */
  const resolve = useCallback(async (actionId: string, approved: boolean) => {
    const pending = store.get().live.pending;
    if (pending?.id !== actionId || store.locked) return;
    store.pressed = performance.now();
    store.hold(); store.set({ error: null, answerRefused: null });
    store.announce(CONTINUING);
    store.active = store.turnOf(pending.runId);
    await stream({ resolution: { pending: pending.id, approved } }, false);
  }, [store, stream]);
  /** End a request that waits: the documented abandonment settles it with the
   * waiting action not done, and the pane words that line for a stopped
   * request. By request, because its turn may be on another page. */
  const abandon = useCallback(async (runId: string) => {
    if (store.locked) return;
    const { live } = store.get();
    store.hold(); store.set({ error: null }); store.stopping(runId);
    store.stoppedPending = live.runId === runId && live.pending ? live.pending.id
      : store.remembered.find((turn) => turn.runId === runId)?.actionId ?? null;
    store.active = store.turnOf(runId);
    try { await applyReceipt(await json<RunSnapshot>(runPath(runId), { method: "DELETE" })); }
    catch (e) {
      // An ambiguous failure: the abandonment
      // may have landed with its response lost. The card leaves, the run's
      // receipt is the authority, and if that read fails too the recovery
      // door stays, leading to the same read; a retry never pretends the
      // card is still open.
      if (live.runId === runId) replace({ ...store.get().live, pending: null });
      store.set({ recoveryId: runId });
      try { await readOutcome(runId); }
      catch (read) { store.set({ error: failed(read, "The request couldn't be stopped. Check its outcome.") }); void e; }
    }
    finally { store.release(); }
  }, [applyReceipt, readOutcome, replace, store]);
  /** Stop. While a card waits its request is ended. While the turn executes:
   * cancellation, the flight aborted, the outcome read as always. The press is
   * kept until something says how the request stands: it may have come to its
   * question meanwhile, or never have got the answer, and then it is ended as
   * well. */
  const stop = useCallback(async () => {
    const { live, busy } = store.get();
    if (live.pending && !busy) return abandon(live.pending.runId);
    const id = store.active?.id ?? null;
    store.stopAfterFlight = id;
    if (id) store.stopping(id);
    if (id && !live.pending) store.cancelling = json<RunSnapshot>(`${runPath(id)}/cancel`, { method: "POST" }).then((record) => store.cancelAnswered(record), () => null);
    store.flight?.abort();
  }, [abandon, store]);
  /** A Stop kept while a flight was under way runs as soon as its request is
   * known to wait, and is over once the request is. While neither can be read
   * it stands: a card may not come back that the person has stopped. */
  const abandonRef = useRef(abandon);
  abandonRef.current = abandon;
  const endStopped = useCallback(() => {
    const kept = store.stopAfterFlight;
    if (!kept || store.locked) return;
    const { waiting, recoveryId } = store.get(), waits = waiting.some((action) => action.runId === kept);
    if (!waits && (recoveryId === kept || store.remembered.some((turn) => turn.runId === kept))) return;
    store.stopAfterFlight = null;
    if (waits) void abandonRef.current(kept);
  }, [store]);
  afterFlightRef.current = () => { store.release(); endStopped(); };
  // Whatever read it: the door to the outcome, or a look at what waits.
  useEffect(endStopped, [endStopped, settled, state.waiting]);
  /** A proposal was inserted: the turn remembers how, so the block says so. */
  const markInserted = useCallback((runId: string, index: number, outcome: InsertOutcome) => {
    store.set((s) => ({ turns: s.turns.map((t) => t.role === "assistant" && t.runId === runId ? { ...t, inserted: { ...t.inserted, [index]: outcome } } : t) }));
  }, [store]);
  /** The red box of a failed reply goes, by its × or because the key that was
   * refused has been replaced. */
  const forgetFailure = useCallback((of: (turn: Turn) => boolean) => {
    store.set((s) => ({ turns: s.turns.map((t) => t.failure && of(t) ? { ...t, failure: undefined, about: undefined } : t) }));
  }, [store]);
  return { status, statusFailed, setStatusFailed, setStatusAttempt, turns, input, setInput, busy, phase, announcements,
    live, streaming: live.segment !== undefined, error, setError,
    submit, submitText, resolve, recoveryId, recover, stop, waitingUnread, answerRefused, forgetRefusal: () => store.set({ answerRefused: null }), forgetFailure, tryAgain: offered ? tryAgain : undefined, markInserted };
}
