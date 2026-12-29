"use client";
import { useCallback } from "react";
import type { RunSnapshot } from "@/lib/assistant/runs";
import { requiresRefresh } from "./assistant-event-metadata";
import type { PaneFailure } from "./assistant-words";
import { completedTurns, emptyTurn, lostTurns, recoveredTurn, type LiveTurn } from "./assistant-turn-state";
import { mergeLiveDetail, wordCutReads, wordStoppedGate } from "./record-projection";
import { settlementAnnouncements, terminalWords } from "./turn-announcements";
import { conversation } from "./conversation-store";
import { failed, json, note, RequestError, runPath } from "./assistant-transport";

/**
 * The recovery state (observational recovery): a run's documented receipt
 * applied to the tab's conversation. Recovery only reads; it never
 * repeats a message or an approval. A settled turn keeps its entries
 * (item 1), the recovered actions keep the detail this tab streamed where
 * the receipt holds none, and the pane's failure after a recovery read
 * carries the receipt's own code (item 4).
 */
export function useAssistantRecovery(
  deps: { recoveryId: string | null; onMutate: () => void; replace: (value: LiveTurn) => void },
) {
  const store = conversation;
  const { recoveryId, onMutate, replace } = deps;

  /** `reported`: this submission's outcome was already reported to the
   * person by the route that refused it. `silent`: the pane read this by
   * itself, so the page's own note and its document are left as they are. */
  const applyReceipt = useCallback(async (receipt: RunSnapshot, { reported = false, silent = false } = {}) => {
    const active = store.active;
    if (!active || active.id !== receipt.id) return;
    // A card taken up from the list brings the words that asked with it.
    const current = receipt.pending ? { ...active, message: receipt.pending.message, mapId: receipt.pending.mapId } : active;
    if (receipt.pending) store.waits(receipt.pending); else store.waitsNoLonger(receipt.id);
    if (receipt.state === "reserved") {
      // Nothing was bound. Release the unused slot and restore the draft, so
      // any future submission is a deliberate action.
      await json(runPath(receipt.id), { method: "DELETE" });
      replace(emptyTurn());
      store.set({ input: current.message });
      store.active = null; store.set({ recoveryId: null });
      // The note is for the case where nothing said why: a refusal already
      // reported for this submission stands, so the person reads the reason
      // and not only that nothing happened.
      if (!reported) store.set({ error: note("The message wasn't started. You can send it again.") });
      return;
    }
    const streamed = store.get().live;
    const shown = streamed.runId === receipt.id;
    // The refusal of this turn's answer stands in it and says enough.
    const told = store.get().answerRefused?.runId === receipt.id;
    const checking = store.get().recoveryId === receipt.id;
    const read = recoveredTurn(receipt);
    // The receipt keeps no result body: a refusal's own text stays from the
    // stream this tab saw. The turn's message and run stay on the live
    // turn: a parked or still-settling turn keeps its view. A gate this
    // pane's Stop ended is worded for a stopped request, and a read that the
    // end cut off for what it was.
    const recovered = { ...read, actions: wordCutReads(wordStoppedGate(mergeLiveDetail(read.actions, streamed.actions), store.stoppedPending), streamed.actions, receipt), runId: receipt.id,
      ...(current.message ? { message: current.message } : {}), ...(current.origin ? { origin: current.origin } : {}), mapId: receipt.pending?.mapId ?? current.mapId };
    store.stoppedPending = null;
    replace(recovered);
    if (!silent && requiresRefresh(receipt.actions)) onMutate();
    if (receipt.state === "running") {
      if (silent && checking) return;
      store.set({ recoveryId: receipt.id, error: told ? null : note("The request is still settling. Check its outcome before starting another turn.") });
      return;
    }
    store.set({ recoveryId: null });
    if (receipt.pending) {
      // It waits: from here the list and the tab's memory hold it, and a
      // reload finds it there rather than as a request under way.
      store.active = null;
    } else {
      store.forget(receipt.id);
      store.set((s) => ({ turns: [...s.turns.filter((t) => t.runId !== receipt.id), ...completedTurns(receipt.id, current.message, recovered, current.origin)] }));
      // The settled turn holds its message and entries now; the live turn
      // empties under the same run's key.
      replace(emptyTurn());
      store.active = null;
      // The outcomes the stream did not carry, then the terminal outcome.
      if (!silent || shown) store.announce(...settlementAnnouncements(streamed.actions, recovered.actions, receipt.state));
    }
    // The recovery path keeps the receipt's own code.
    const outcome: PaneFailure | null = receipt.error ? { code: receipt.error.code, message: receipt.error.message, ...(receipt.error.detail ? { detail: receipt.error.detail } : {}) }
      : told ? null
      : receipt.state === "interrupted" ? note("The request stopped. Recorded actions show what completed. Send a new message to continue.")
      : receipt.state === "unavailable" ? note("This request is no longer available. It will not be repeated.") : null;
    const trimmed = receipt.incomplete ? "Some text or arguments were omitted from this recovery record." : null;
    if (silent && !checking && !outcome && !trimmed) return;
    store.set({ error: outcome ? { ...outcome, message: [outcome.message, trimmed].filter(Boolean).join(" ") } : trimmed ? note(trimmed) : null });
  }, [onMutate, replace, store]);

  /** The server does not know this request. If it was a waiting one, its turn
   * ends here, with a line that is true whatever became of it. */
  const lose = useCallback((runId: string, silent = false): boolean => {
    const known = store.remembered.find((turn) => turn.runId === runId);
    if (!known) return false;
    const { live, recoveryId: checking } = store.get(), shown = live.runId === runId;
    const lost = lostTurns(store.turnOf(runId), shown ? live : emptyTurn(), known.approved === true);
    store.forget(runId); store.waitsNoLonger(runId);
    store.active = null;
    store.set((s) => ({ turns: [...s.turns.filter((turn) => turn.runId !== runId), ...lost], recoveryId: null, ...(shown ? { live: emptyTurn() } : {}), ...(silent && checking !== runId ? {} : { error: null }) }));
    const said = lost.at(-1)?.note;
    if (shown && said) store.announce(said);
    return true;
  }, [store]);

  const readOutcome = useCallback(async (id: string, reported = false) => {
    try { await applyReceipt(await json<RunSnapshot>(runPath(id)), { reported }); }
    catch (e) {
      if (e instanceof RequestError && e.status === 404) {
        if (lose(id)) return;
        store.set({ recoveryId: null }); store.active = null;
        const gone = terminalWords("unavailable"); if (gone) store.announce(gone);
        // No run owns the pane now, so its bound pair goes with it: a pair
        // no run holds would go on locking the picker over a composer that
        // will take the next message.
        replace({ ...store.get().live, pending: null, choice: undefined });
        store.waitsNoLonger(id);
      }
      throw e;
    }
  }, [applyReceipt, lose, replace, store]);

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
