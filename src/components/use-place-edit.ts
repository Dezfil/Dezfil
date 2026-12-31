"use client";

import { useRef, useState } from "react";
import { useOpenSaves } from "./auth/open-saves";
import { tooLong } from "./name-limit";
import { useUnsavedNote } from "./unsaved-note";

interface Edit {
  /** This opening of the field, and no other: a field that goes can still be left. */
  readonly nth: number;
  readonly of: string;
  /** What stood in the field as it was opened: the text that is stored, or the
   * one on its way. */
  readonly from: string;
  readonly text: string;
  readonly problem: string | null;
  /** Its field was left by Enter: the person is still at it. */
  readonly byKey?: boolean;
}

/** Why a text was not taken. With `from`, another text is stored by now: the
 * next attempt is made on that one, which the person has been told. */
export type NotTaken = string | { problem: string; from: string };

/**
 * A text edited in its place and saved when its field is left. One that is
 * not taken comes back into the field as it was typed, with the reason, so
 * it is never shown as saved and never has to be typed again. `save` answers
 * with that reason, or null once the text is stored or there is nothing to
 * store. It is told the text that this one is to replace: the one the field
 * was opened with, or the one saved from here before it. A text longer than
 * `limit` is not sent at all: it stays in its field.
 *
 * A text on its way is the one that the place shows, that the field opens with
 * and that Escape goes back to: it was left with that one. The place asks for
 * it by `shown`.
 *
 * Where a page has several, each text is held by what it is of: one that is
 * refused while another is edited waits for that one, and comes back into its
 * own field once the other has ended.
 */
export function usePlaceEdit(save: (text: string, of: string, from: string) => Promise<NotTaken | null>, limit = Infinity) {
  const [edit, show] = useState<Edit | null>(null);
  // As of now, not as last drawn: a field that goes can still be left.
  const now = useRef<Edit | null>(null);
  const set = (next: Edit | null) => { now.current = next; show(next); };
  const opened = useRef(0);
  const enter = (next: Omit<Edit, "nth">) => set({ ...next, nth: opened.current += 1 });
  const out = useRef(0);
  /** The texts that were sent and not answered yet. */
  const [sent, setSent] = useState<ReadonlyMap<string, string>>(new Map());
  /** The texts that were not taken and have no field at the moment. */
  const kept = useRef(new Map<string, Edit>());
  /** How often each was saved: only the last attempt speaks for its text. */
  const tries = useRef(new Map<string, number>());
  /** The save each waits for, and what the last one stored: a field that was
   * opened before that shows the text from before it. */
  const under = useRef(new Map<string, Promise<unknown>>());
  const stored = useRef(new Map<string, { text: string; until: number }>());

  const end = () => {
    const [next] = kept.current.values();
    if (!next) { set(null); return; }
    kept.current.delete(next.of);
    enter(next);
  };
  /** `from` is the text that is stored, as far as it was known. */
  const refuse = (text: Edit, from: string) => {
    const open = now.current;
    if (!open) enter(text);
    else if (open.of !== text.of) kept.current.set(text.of, text);
    // Opened again meanwhile: what is typed there now goes before it.
    else if (open.text === open.from) enter(text);
    // It was typed over one that will not be stored.
    else set({ ...open, from });
  };
  useUnsavedNote(edit !== null);
  useOpenSaves({ open: () => out.current > 0, refused: () => now.current?.problem != null || kept.current.size > 0 });
  const shown = (stored: string, of = "") => sent.get(of) ?? stored;
  return {
    edit,
    /** The text as it stands in its place: the one on its way, or `stored`. */
    shown,
    /** Why the text cannot be kept as it stands: said while it is typed. */
    long: edit && tooLong(edit.text, limit),
    /** Opens the field over what is stored; `of` names which one, where a page has several. */
    open: (stored: string, of = "") => {
      const text = shown(stored, of);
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
      if (left.text.trim() === left.from.trim()) return;
      out.current += 1;
      const attempt = (tries.current.get(left.of) ?? 0) + 1;
      tries.current.set(left.of, attempt);
      setSent((texts) => new Map(texts).set(left.of, left.text.trim()));
      const send = async () => {
        const own = stored.current.get(left.of), from = own && left.nth <= own.until ? own.text : left.from;
        const no = await save(left.text, left.of, from);
        // What was opened or typed over this one until now stands on what is
        // stored: this text, or where it was refused the one from before it.
        stored.current.set(left.of, { text: no === null ? left.text : from, until: opened.current });
        if (no !== null && tries.current.get(left.of) === attempt) refuse({ ...left, from, byKey, ...(typeof no === "string" ? { problem: no } : no) }, from);
      };
      const before = under.current.get(left.of);
      const saving = (before ? before.then(send) : send()).finally(() => {
        out.current -= 1;
        if (under.current.get(left.of) === saving) under.current.delete(left.of);
        if (tries.current.get(left.of) === attempt) setSent((texts) => new Map([...texts].filter(([of]) => of !== left.of)));
      });
      under.current.set(left.of, saving);
    },
  };
}

export type PlaceEdit = ReturnType<typeof usePlaceEdit>;
