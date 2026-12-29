"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import type { DocumentSequence } from "../document-sequence";
import type { EditDrafts } from "./edit-drafts";
import type { Whisper } from "./save-whisper";
import type { SaveState } from "./use-layout-saves";
import type { FailedSave } from "./workflow-states";

type Kept = "layout" | "recipe";
type Drafts = Pick<EditDrafts, "failure" | "retries">;

const SAID_MS = 1400;

export interface SaveWords {
  whisper: Whisper | null;
  /** The canvas's and the steps' failed saves as the one thing they are to a
   * person: a change that is not stored. Trying again sends them all. */
  failed: FailedSave | null;
  say: (whisper: Whisper) => void;
  /** Says it, and lets it go after a while. */
  sayFor: (whisper: Whisper, ms?: number) => void;
  /** An owner has nothing more to say. */
  hush: (owner: Whisper["owner"]) => void;
  onLayout: (state: SaveState) => void;
  onRecipe: (state: SaveState) => void;
  /** The steps' own record of what failed, which outlives the next save that
   * is accepted. */
  holdDrafts: (drafts: Drafts | null) => void;
}

/**
 * The page's saves in words. One line for what passes, owned by whoever last
 * spoke, and one record of failure per owner: a layout that is stored says
 * nothing of a step that is not.
 */
export function useSaveWords(document: DocumentSequence): SaveWords {
  const [whisper, setWhisper] = useState<Whisper | null>(null);
  const [failures, setFailures] = useState<Partial<Record<Kept, () => void>>>({});
  const [trying, setTrying] = useState(false);
  const drafts = useRef<Drafts | null>(null);
  const holdDrafts = useCallback((held: Drafts | null) => { drafts.current = held; }, []);

  // A timer clears only the message its owner set, and there is one per
  // owner: a "Saved" that follows another within the fade would otherwise be
  // cleared by the earlier one's timer.
  const timers = useRef<Partial<Record<Whisper["owner"], number>>>({});
  const stopTimer = useCallback((owner: Whisper["owner"]) => {
    const pending = timers.current[owner];
    if (pending === undefined) return;
    window.clearTimeout(pending);
    delete timers.current[owner];
  }, []);
  const hush = useCallback((owner: Whisper["owner"]) => {
    stopTimer(owner);
    setWhisper((now) => (now?.owner === owner ? null : now));
  }, [stopTimer]);
  const say = useCallback((next: Whisper) => {
    stopTimer(next.owner);
    setWhisper(next);
  }, [stopTimer]);
  const sayFor = useCallback((next: Whisper, ms = SAID_MS) => {
    say(next);
    timers.current[next.owner] = window.setTimeout(() => hush(next.owner), ms);
  }, [hush, say]);

  const wordsFor = useCallback((owner: Kept) => (next: SaveState) => {
    if (next.kind === "saving") {
      say({ owner, text: "Saving…", saving: true });
      return;
    }
    // A step's failure stands until that step is stored, whatever else is.
    const standing = next.kind === "saved" && owner === "recipe" ? drafts.current?.failure() ?? null : next;
    const retry = standing?.kind === "failed" ? standing.retry : null;
    setFailures((now) => {
      if (now[owner] === retry || (!retry && !now[owner])) return now;
      const next = { ...now };
      if (retry) next[owner] = retry;
      else delete next[owner];
      return next;
    });
    if (next.kind === "saved" && !retry) sayFor({ owner, text: "Saved" });
    else hush(owner);
  }, [hush, say, sayFor]);
  const onLayout = useMemo(() => wordsFor("layout"), [wordsFor]);
  const onRecipe = useMemo(() => wordsFor("recipe"), [wordsFor]);

  const failed = useMemo<FailedSave | null>(() => {
    const own = Object.values(failures);
    if (own.length === 0) return null;
    return {
      trying,
      retry: () => {
        for (const retry of new Set([...(drafts.current?.retries() ?? []), ...own])) retry();
        // A locked canvas sends nothing, and says why at its foot.
        if (!document.pending) return;
        setTrying(true);
        void document.idle().finally(() => setTrying(false));
      },
    };
  }, [document, failures, trying]);

  return { whisper, failed, say, sayFor, hush, onLayout, onRecipe, holdDrafts };
}
