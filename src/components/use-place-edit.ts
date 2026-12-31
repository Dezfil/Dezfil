"use client";

import { useRef, useState } from "react";
import { useOpenSaves } from "./auth/open-saves";
import { tooLong } from "./name-limit";
import { useUnsavedNote } from "./unsaved-note";

interface Edit {
  /** This opening of the field, and no other: a field that goes can still be left. */
  readonly nth: number;
  readonly of: string;
  /** What stood in the field as it was opened. */
  readonly from: string;
  readonly text: string;
  readonly problem: string | null;
  /** Its field was left by Enter: the person is still at it. */
  readonly byKey?: boolean;
}

/**
 * A text edited in its place and saved when its field is left. One that is
 * not taken comes back into the field as it was typed, with the reason, so
 * it is never shown as saved and never has to be typed again. `save` answers
 * with that reason, or null once the text is stored or there is nothing to
 * store. A text longer than `limit` is not sent at all: it stays in its field.
 *
 * Where a page has several, each text is held by what it is of: one that is
 * refused while another is edited waits for that one, and comes back into its
 * own field once the other has ended.
 */
export function usePlaceEdit(save: (text: string, of: string) => Promise<string | null>, limit = Infinity) {
  const [edit, show] = useState<Edit | null>(null);
  // As of now, not as last drawn: a field that goes can still be left.
  const now = useRef<Edit | null>(null);
  const set = (next: Edit | null) => { now.current = next; show(next); };
  const opened = useRef(0);
  const enter = (next: Omit<Edit, "nth">) => set({ ...next, nth: opened.current += 1 });
  const out = useRef(0);
  /** The texts that were not taken and have no field at the moment. */
  const kept = useRef(new Map<string, Edit>());
  /** How often each was saved: only the last attempt speaks for its text. */
  const tries = useRef(new Map<string, number>());

  const end = () => {
    const [next] = kept.current.values();
    if (!next) { set(null); return; }
    kept.current.delete(next.of);
    enter(next);
  };
  const refuse = (text: Edit) => {
    const open = now.current;
    if (!open) enter(text);
    else if (open.of !== text.of) kept.current.set(text.of, text);
    // Opened again meanwhile: what is typed there now goes before it.
    else if (open.text === open.from) enter(text);
  };
  useUnsavedNote(edit !== null);
  useOpenSaves({ open: () => out.current > 0, refused: () => now.current?.problem != null || kept.current.size > 0 });
  return {
    edit,
    /** Why the text cannot be kept as it stands: said while it is typed. */
    long: edit && tooLong(edit.text, limit),
    /** Opens the field over a text; `of` names which one, where a page has several. */
    open: (text: string, of = "") => {
      const standing = now.current, waiting = kept.current.get(of);
      if (standing?.problem != null && standing.of !== of) kept.current.set(standing.of, standing);
      kept.current.delete(of);
      enter(waiting ?? { of, from: text, text, problem: null });
    },
    type: (text: string) => { if (now.current) set({ ...now.current, text, problem: null }); },
    /** Ends the edit; what was typed goes with it. */
    close: end,
    /** What it is of is gone, and its text with it. */
    forget: (of: string) => {
      kept.current.delete(of);
      if (now.current?.of === of) end();
    },
    /** The field is left, by Enter or by going elsewhere. */
    leave: (byKey = false) => {
      const left = now.current;
      if (!left || left.nth !== edit?.nth) return;
      const long = tooLong(left.text, limit);
      if (long) { set({ ...left, problem: long }); return; }
      end();
      if (left.text === left.from) return;
      out.current += 1;
      const attempt = (tries.current.get(left.of) ?? 0) + 1;
      tries.current.set(left.of, attempt);
      void save(left.text, left.of).then((problem) => {
        if (problem !== null && tries.current.get(left.of) === attempt) refuse({ ...left, problem, byKey });
      }).finally(() => { out.current -= 1; });
    },
  };
}

export type PlaceEdit = ReturnType<typeof usePlaceEdit>;
