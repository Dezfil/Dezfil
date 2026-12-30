"use client";
import { useCallback, useLayoutEffect, useRef } from "react";
import { conversation } from "./conversation-store";

/**
 * A control that takes the place of another one under the pointer gets the
 * second half of a double click, and the second Enter. For half a second it
 * does nothing with either, where that would do something nobody has read or
 * chosen: approve the next question, or send a draft that stood hidden.
 */
const SECOND_PRESS_MS = 500;
const since = (at: number | null) => at === null ? Infinity : performance.now() - at;

/** For Try again: a press on a card or on Try again itself can fail at once,
 * and put that button under its own second half. */
export const isSecondPress = () => since(conversation.pressed) < SECOND_PRESS_MS;

/** For Stop, which gets the focus from Try again: the second Enter would stop
 * what the first one began. A pointer has to travel there, and means it. */
export const isSecondEnter = (press: { detail: number }) => press.detail === 0 && conversation.replaced !== null && isSecondPress();

/** For a card that follows another one without a message in between. The first
 * card takes a press at once. */
export function useFollowingCard(actionId: string | undefined): () => boolean {
  const drawn = useRef<number | null>(null);
  useLayoutEffect(() => { if (actionId !== undefined && conversation.cardFollows(actionId)) drawn.current = performance.now(); }, [actionId]);
  return useCallback(() => since(drawn.current) < SECOND_PRESS_MS, []);
}

/** For Send where Stop stood until now: only the words that were there at that
 * moment are held back, since whoever has typed others means to send them. */
export function useSendAfterStop(stop: boolean, words: string): () => boolean {
  const turned = useRef<{ at: number; words: string } | null>(null);
  const before = useRef(stop);
  useLayoutEffect(() => {
    if (before.current && !stop) turned.current = { at: performance.now(), words };
    before.current = stop;
  }, [stop, words]);
  return useCallback(() => turned.current?.words === words && since(turned.current.at) < SECOND_PRESS_MS, [words]);
}
