import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** Tells when an element goes with the focus in it, while the browser still
 * knows. */
export function useGoneWithFocus(ref: RefObject<HTMLElement | null>, onGone: () => void): void {
  useLayoutEffect(() => {
    const held = ref.current;
    return () => { if (held?.contains(document.activeElement)) onGone(); };
  }, [ref, onGone]);
}

/** Answers what to call when something has gone with the focus. `then` moves
 * the focus on, after the commit: React puts it back where it was before it. */
export function useMoveFocusOn(then: () => void): () => void {
  const dropped = useRef(false);
  useLayoutEffect(() => {
    if (!dropped.current) return;
    dropped.current = false;
    then();
  });
  return useCallback(() => { dropped.current = true; }, []);
}
