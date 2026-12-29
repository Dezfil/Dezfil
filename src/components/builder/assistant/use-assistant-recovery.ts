"use client";
import { useCallback } from "react";
import type { RunSnapshot } from "@/lib/assistant/runs";
import { mayAskAgain } from "./ask-again";
import { requiresRefresh } from "./assistant-event-metadata";
import { NOT_STARTED, STILL_SETTLING, TRIMMED, note, type PaneFailure } from "./assistant-words";
import { completedTurns, emptyTurn, goneTurns, lostTurns, recoveredTurn, type LiveTurn } from "./assistant-turn-state";
import { endedNote, turnEnd } from "./turn-ending";
import { mergeLiveDetail, wordCutReads, wordStoppedGate } from "./record-projection";
import { settlementAnnouncements } from "./turn-announcements";
import { conversation, type ActiveTurn } from "./conversation-store";
import { failed, json, RequestError, runPath } from "./assistant-transport";

/** A request that was cut off ends a moment later: how long to wait before
 * each further look, until the pane says that it is still settling. */
const SETTLING_LOOKS_MS = [120, 380, 900];
/** How long the answer to a Stop is waited for before the first look. */
const CANCEL_MS = 1_000;
const pause = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

/**
 * The recovery state (observational recovery): a run's documented receipt
 * applied to the tab's conversation. Recovery only reads; it never
 * repeats a message or an approval. A settled turn keeps its entries
 * (item 1), the recovered actions keep the detail this tab streamed where
 * the receipt holds none, and how the turn ended stands in the turn itself,
 * a failure with the receipt's own code (item 4).
 */
export function useAssistantRecovery(
  deps: { recoveryId: string | null; onMutate: () => void; replace: (value: LiveTurn) => void },
) {
  const store = conversation;
  const { recoveryId, onMutate, replace } = deps;

  /** Put a record on view, over what this tab saw of its request. The receipt
   * keeps no result body: a refusal's own text stays from the stream this tab
   * saw. The turn's message and run stay on the live turn: a parked or
   * still-settling turn keeps its view. A gate this pane's Stop ended is worded
   * for a stopped request, and a read that the end cut off for what it was. */
  const takeUp = useCallback((receipt: RunSnapshot, current: ActiveTurn, atStop: ReadonlySet<string> | undefined) => {
    const streamed = store.get().live;
    const read = recoveredTurn(receipt);
    const recovered = { ...read, actions: wordCutReads(wordStoppedGate(mergeLiveDetail(read.actions, streamed.actions), store.stoppedPending), atStop, receipt), runId: receipt.id,
      ...(current.message ? { message: current.message } : {}), ...(current.origin ? { origin: current.origin } : {}), mapId: receipt.pending?.mapId ?? current.mapId, ...(current.about ? { about: current.about } : {}) };
    replace(recovered);
    return { streamed, recovered };
  }, [replace, store]);
  /** A look at a request that still runs. The next one may find a server that
   * knows nothing of it any more, so what this one says is kept at once. */
  const keep = useCallback((receipt: RunSnapshot) => {
    const { active } = store;
    if (active?.id !== receipt.id || receipt.state !== "running") return;
    const { streamed, recovered } = takeUp(receipt, active, undefined);
    store.announce(...settlementAnnouncements(streamed.actions, recovered.actions, receipt.state));
  }, [store, takeUp]);

  /** `reported`: why the route itself refused what was sent. `cut`: this tab
   * ended the stream, by Stop or by leaving the page. `silent`: the pane read
   * this by itself, so the page's own note and its document are left as they are. */
  const applyReceipt = useCallback(async (receipt: RunSnapshot, { reported = null, cut = false, silent = false }: { reported?: PaneFailure | null; cut?: boolean; silent?: boolean } = {}) => {
    const active = store.active;
    if (!active || active.id !== receipt.id) return;
    // A card taken up from the list brings the words that asked with it.
    const current = receipt.pending ? { ...active, message: receipt.pending.message, mapId: receipt.pending.mapId } : active;
    if (receipt.pending) store.waits(receipt.pending); else store.waitsNoLonger(receipt.id);
    const atStop = store.stopped.get(receipt.id), stopped = atStop !== undefined;
    if (receipt.state !== "running") store.stopped.delete(receipt.id);
    if (receipt.state === "reserved") {
      // Nothing was bound. Release the unused slot and restore the draft, so
      // any future submission is a deliberate action.
      await json(runPath(receipt.id), { method: "DELETE" });
      store.giveBack(current.message);
      store.active = null; store.set({ recoveryId: null });
      // The note is for the case where nothing said why: the reason a route
      // gave says more than that nothing happened.
      if (!reported && (stopped || cut)) store.say(NOT_STARTED); else store.set({ error: reported ?? note(NOT_STARTED) });
      return;
    }
    store.replaced = null;
    const shown = store.get().live.runId === receipt.id;
    // The refusal of this turn's answer stands in it and says enough.
    const told = store.get().answerRefused?.runId === receipt.id;
    const checking = store.get().recoveryId === receipt.id;
    const { streamed, recovered } = takeUp(receipt, current, atStop);
    store.stoppedPending = null;
    if (!silent && requiresRefresh(receipt.actions)) onMutate();
    if (receipt.state === "running") {
      if (silent && checking) return;
      store.set({ recoveryId: receipt.id });
      if (told) store.set({ error: null }); else store.say(STILL_SETTLING);
      return;
    }
    store.set({ recoveryId: null });
    if (receipt.pending) {
      // It waits: from here the list and the tab's memory hold it, and a
      // reload finds it there rather than as a request under way.
      store.active = null;
    } else {
      store.forget(receipt.id);
      const end = turnEnd(receipt, recovered.actions, stopped);
      const again = mayAskAgain(end.failure, receipt.actions) ? current.about : undefined;
      store.set((s) => ({ turns: [...s.turns.filter((t) => t.runId !== receipt.id), ...completedTurns(receipt.id, current.message, recovered, current.origin, { ...end, ...(again ? { about: again } : {}) })] }));
      // The settled turn holds its message and entries now; the live turn
      // empties under the same run's key.
      replace(emptyTurn());
      store.active = null;
      // The outcomes the stream did not carry, then the terminal outcome.
      if (!silent || shown) store.announce(...settlementAnnouncements(streamed.actions, recovered.actions, receipt.state, told ? undefined : end.note));
    }
    if (receipt.pending && receipt.incomplete) store.say(TRIMMED);
    // A card that is back says nothing of why its answer was not taken.
    else if (!silent || checking) store.set({ error: receipt.pending ? reported : null });
  }, [onMutate, replace, store, takeUp]);

  /** The server does not know this request. Its turn ends here, with a line
   * that is true whatever became of it, or with what broke, where the route or
   * the stream had said so. */
  const lose = useCallback((runId: string, { reported = null, silent = false }: { reported?: PaneFailure | null; silent?: boolean } = {}) => {
    const known = store.remembered.find((turn) => turn.runId === runId);
    const { live, recoveryId: checking } = store.get(), shown = live.runId === runId;
    // One that this tab has never shown leaves nothing to finish.
    if (silent && !known && !shown) return;
    const turn = store.turnOf(runId), held = shown ? live : emptyTurn();
    // After the stream has said what broke, nothing waits or runs any more.
    const reason = known && !held.broke ? undefined : reported ?? held.broke;
    const again = !reported && mayAskAgain(held.broke, held.actions) ? turn.about : undefined;
    const lost = known && !reason ? lostTurns(turn, held, known.approved === true)
      : goneTurns(turn, held, reason ? { failure: reason, ...(again ? { about: again } : {}) } : { note: endedNote(store.stopped.has(runId), held.actions) });
    store.forget(runId); store.waitsNoLonger(runId); store.stopped.delete(runId);
    store.active = null; store.replaced = null;
    store.set((s) => ({ turns: [...s.turns.filter((turn) => turn.runId !== runId), ...lost], recoveryId: null, ...(shown ? { live: emptyTurn() } : {}), ...(silent && checking !== runId ? {} : { error: null }) }));
    const said = lost.at(-1)?.note;
    if ((shown || !silent) && said) store.announce(said);
  }, [store]);

  const readOutcome = useCallback(async (id: string, how: { reported?: PaneFailure | null; cut?: boolean } = {}) => {
    try {
      const answered = how.cut ? await Promise.race([store.cancelling, pause(CANCEL_MS)]) : null;
      if (answered) keep(answered);
      let receipt = await json<RunSnapshot>(runPath(id));
      for (const wait of how.cut ? SETTLING_LOOKS_MS : []) {
        if (receipt.state !== "running") break;
        keep(receipt);
        await pause(wait);
        receipt = await json<RunSnapshot>(runPath(id));
      }
      await applyReceipt(receipt, how);
    } catch (e) {
      if (!(e instanceof RequestError && e.status === 404)) throw e;
      lose(id, how);
    }
  }, [applyReceipt, keep, lose, store]);

  const recover = useCallback(async (id = recoveryId ?? undefined) => {
    if (!id || store.locked) return;
    // An observational read: busy, but not executing.
    store.hold(); store.set({ reading: true, error: null });
    store.active = store.turnOf(id);
    store.set({ recoveryId: id });
    try { await readOutcome(id); }
    catch (e) { store.set({ error: failed(e, "The request outcome couldn't be read.") }); }
    finally { store.release(); }
  }, [readOutcome, recoveryId, store]);

  return { applyReceipt, lose, readOutcome, recover };
}
