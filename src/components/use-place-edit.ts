"use client";

import { useRef, useState } from "react";
import { useOpenSaves } from "./auth/open-saves";
import { useUnsavedNote } from "./unsaved-note";

interface Edit { readonly of: string; readonly text: string; readonly problem: string | null }

/**
 * A text edited in its place and saved when its field is left. One that is
 * not taken comes back into the field as it was typed, with the reason, so
 * it is never shown as saved and never has to be typed again. `save` answers
 * with that reason, or null once the text is stored or there is nothing to
 * store.
 */
export function usePlaceEdit(save: (text: string, of: string) => Promise<string | null>) {
  const [edit, show] = useState<Edit | null>(null);
  // As of now, not as last drawn: a field that goes can still be left.
  const now = useRef<Edit | null>(null);
  const set = (next: Edit | null) => { now.current = next; show(next); };
  const out = useRef(0);
  useUnsavedNote(edit !== null);
  useOpenSaves({ open: () => out.current > 0, refused: () => now.current?.problem != null });
  return {
    edit,
    /** Opens the field over a text; `of` names which one, where a page has several. */
    open: (text: string, of = "") => set({ of, text, problem: null }),
    type: (text: string) => { if (now.current) set({ ...now.current, text, problem: null }); },
    /** Ends the edit; what was typed goes with it. */
    close: () => set(null),
    /** The field is left. */
    leave: () => {
      const left = now.current;
      if (!left) return;
      set(null);
      out.current += 1;
      void save(left.text, left.of).then((problem) => {
        // Another edit begun meanwhile keeps the field.
        if (problem !== null && !now.current) set({ ...left, problem });
      }).finally(() => { out.current -= 1; });
    },
  };
}
