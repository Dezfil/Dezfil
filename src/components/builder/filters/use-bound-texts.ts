"use client";

import { useCallback, useRef, useState } from "react";
import type { Refused, Side } from "./BoundBoxes";

type Pair<T> = readonly [T, T];
const both = <T, R>([low, high]: Pair<T>, of: (value: T, side: Side) => R): Pair<R> => [of(low, 0), of(high, 1)];

/**
 * The texts in the two boxes of a filter's bounds. A box shows its stored
 * bound until somebody is in it. From then on the text is theirs, whatever is
 * stored meanwhile: the answer to the save of the other box, somebody else's
 * change, an undo. A box left without typing shows the stored bound again, and
 * a typed text stays until a save takes it along or a drag of the brush
 * replaces it. A refused text has not been saved, so it stays with its reason.
 * Escape is the way back: to the bound as it was accepted last, by whomever.
 */
export function useBoundTexts(first: Pair<string>) {
  const [texts, setTexts] = useState(first);
  const [refused, setRefused] = useState<Refused>(null);
  // The handlers and the answers to saves read what stands there now.
  const now = useRef(texts);
  const held = useRef<Pair<"in" | "typed" | null>>([null, null]);

  const put = useCallback((next: Pair<string>) => { now.current = next; setTexts(next); }, []);
  const hold = useCallback((side: Side, how: "in" | "typed" | null) => {
    held.current = both(held.current, (was, each) => (each === side ? how : was));
  }, []);

  /** Shows the stored bounds in the boxes that are nobody's. */
  const show = useCallback((stored: Pair<string>) => {
    const { current: whose } = held;
    put(both(stored, (text, side) => (whose[side] ? now.current[side] : text)));
    setRefused((reason) => (reason && whose[reason.side] === "typed" ? reason : null));
  }, [put]);

  /** Gives both boxes back to what is stored: their texts are being saved, or
   * the brush has the bounds. */
  const release = useCallback(() => {
    held.current = [null, null];
    setRefused(null);
  }, []);

  const write = useCallback((side: Side, text: string) => put(both(now.current, (was, each) => (each === side ? text : was))), [put]);
  /** Somebody came into a box that reads `text`. Another text can be on its
   * way there; written now it would take the mark off the one they type over. */
  const enter = useCallback((side: Side, text: string) => {
    if (held.current[side] === null) hold(side, "in");
    write(side, text);
  }, [hold, write]);
  const type = useCallback((side: Side, text: string) => { hold(side, "typed"); write(side, text); }, [hold, write]);
  /** Escape: the bound accepted last is in the box again. Where that is the
   * one in force the box is as when it was entered; else leaving it saves it. */
  const takeBack = useCallback((side: Side, text: string, inForce: boolean) => {
    hold(side, inForce ? "in" : "typed");
    write(side, text);
    setRefused((reason) => (reason?.side === side ? null : reason));
  }, [hold, write]);
  /** Whether something was typed in the box that is left. */
  const leave = useCallback((side: Side) => {
    if (held.current[side] === "typed") return true;
    hold(side, null);
    return false;
  }, [hold]);

  return { texts, refused, now, show, release, refuse: setRefused, enter, type, takeBack, leave };
}
