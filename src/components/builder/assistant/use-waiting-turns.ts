"use client";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { RunSnapshot, WaitingAction } from "@/lib/assistant/runs";
import { requiresRefresh } from "./assistant-event-metadata";
import { json, RequestError, runPath } from "./assistant-transport";
import { pageShown, personIsWriting } from "./composer-focus";
import { conversation } from "./conversation-store";
import { nextRead, waitingOn } from "./waiting-turns";

/** Longer than a press on Send takes after the box was left. */
const LEFT_THE_BOX_MS = 500;

/** The record of a request, or null for one the server does not know. */
async function record(runId: string): Promise<RunSnapshot | null> {
  try { return await json<RunSnapshot>(runPath(runId)); }
  catch (e) { if (e instanceof RequestError && e.status === 404) return null; throw e; }
}

/**
 * What waits on this page's map, found by the pane itself: as it opens, after
 * each turn and, on a map, when the window gets the focus or the person has
 * stopped writing. Which record comes next is decided in waiting-turns.ts; here
 * it is read and put on view. A map whose first read fails says so; a later one
 * that fails changes nothing.
 *
 * It only reads. It holds nothing up while it does: the pane stays free, and
 * whatever starts meanwhile (a message, an answer, another page, a newer look)
 * makes this look's answers worth nothing. It stays outside the document's
 * queue, so looking alone never loads the map or a layer again.
 */
export function useWaitingTurns({ here, settled, input, putOnView, unknown, refresh }: {
  /** The map this page is, or null. */
  here: string | null;
  settled: number;
  /** The words in the message box. */
  input: string;
  /** Show what a record says. */
  putOnView: (receipt: RunSnapshot) => void;
  /** The server does not know this request any more. */
  unknown: (runId: string) => void;
  /** An action that ended elsewhere changed what this page shows. */
  refresh: () => void;
}) {
  const store = conversation;
  const look = async () => {
    if (store.locked) return;
    const mine = store.startLook();
    const current = () => store.isLatestLook(mine) && store.here === here;
    // A page that has just opened has read its document itself.
    const opening = store.opening;
    let changed = false;
    // Every record is read at most once in one look.
    const read = new Set<string>();
    try {
      const { pending } = await json<{ pending: WaitingAction[] }>("/api/assistant/pending");
      // Whether somebody is writing shows only then.
      await pageShown();
      if (!current()) return;
      // The list counts once the record it asks for has come too: until then a
      // card and the dot of its map stand together.
      let list: WaitingAction[] | null = pending;
      const count = () => { if (list) store.set({ waiting: list }); list = null; };
      for (;;) {
        const { live, waiting, recoveryId, input } = store.get();
        const next = nextRead({ here, shown: live.pending, running: recoveryId, waiting: list ?? waiting, remembered: [...store.remembered], writing: personIsWriting(input) });
        if (!next || read.has(next.runId)) break;
        read.add(next.runId);
        const receipt = await record(next.runId);
        if (!current()) return;
        count();
        if (!receipt) {
          store.waitsNoLonger(next.runId);
          unknown(next.runId);
          continue;
        }
        // Listed a moment ago and answered since, for a card this tab never showed.
        if (next.because === "waiting" && !receipt.pending) { store.waitsNoLonger(receipt.id); continue; }
        // The writing may have begun while the record was read.
        if ((receipt.pending || receipt.state === "running") && personIsWriting(store.get().input)) {
          if (receipt.pending) store.waits(receipt.pending);
          break;
        }
        const seen = new Set(live.runId === receipt.id ? live.actions.filter((entry) => entry.status !== "running").map((entry) => entry.id) : []);
        changed ||= requiresRefresh(receipt.actions.filter((action) => !seen.has(action.id)));
        putOnView(receipt);
        if (receipt.state === "running") break;
      }
      count();
      store.opening = false;
      store.set({ waitingUnread: false });
    } catch {
      // Nothing is known of what waits here but the card that is on view, which
      // a request's own record may have brought before the first look ended.
      if (current() && opening && here !== null) store.set(({ live, waiting }) => ({ waiting: waiting.filter(({ id }) => id === live.pending?.id), waitingUnread: true }));
    }
    if (changed && !opening) refresh();
  };
  /** Read through a ref: a look starts when something happened, never because
   * the page was drawn again. */
  const lookRef = useRef(look);
  useLayoutEffect(() => { lookRef.current = look; });
  // Before the page is drawn, so that no other map's card stands on it for
  // even one picture.
  useLayoutEffect(() => { store.arrive(here); }, [here, store]);
  useEffect(() => { void lookRef.current(); }, [here, settled]);
  // A card that was held back while the person wrote comes up once they have
  // left the box or emptied it, their words kept. Not at once: whoever leaves
  // the box to press Send must still find Send there.
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stoppedWriting = useCallback(() => {
    clearTimeout(pause.current);
    pause.current = setTimeout(() => {
      const { live, waiting, input } = store.get();
      if (!live.pending && !personIsWriting(input) && waitingOn(here, waiting).length > 0) void lookRef.current();
    }, LEFT_THE_BOX_MS);
  }, [here, store]);
  useEffect(() => {
    document.addEventListener("focusout", stoppedWriting);
    return () => { document.removeEventListener("focusout", stoppedWriting); clearTimeout(pause.current); };
  }, [stoppedWriting]);
  const empty = input === "";
  useEffect(() => { if (empty) stoppedWriting(); }, [empty, stoppedWriting]);
  const onFocus = useCallback(() => { if (here !== null) void lookRef.current(); }, [here]);
  useEffect(() => {
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [onFocus]);
}
