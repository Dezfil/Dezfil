"use client";

import { useCallback, useEffect, useRef } from "react";

/** How long a picture that was asked for early waits for the map. */
export const PICTURE_WAIT_MS = 30_000;
/** What has come can still move something: numbers make the cards taller, and
 * the legend looks for its place again. The parts have to stand that long. */
const FRAMES = 3;

/** `late`: they did not come in time. `gone`: nobody waits any more. */
export type WaitEnd = "ready" | "late" | "gone";

/** Waits until something is ready and stands. One wait at a time; it ends with
 * whatever asked for it. */
export function usePictureWait(ready: boolean): () => Promise<WaitEnd> {
  const stands = useRef(false);
  const end = useRef<((how: WaitEnd) => void) | null>(null);
  useEffect(() => {
    if (!ready) return;
    let left = FRAMES, frame = 0;
    const next = () => {
      if (left > 0) { left -= 1; frame = requestAnimationFrame(next); return; }
      stands.current = true;
      end.current?.("ready");
    };
    next();
    return () => { cancelAnimationFrame(frame); stands.current = false; };
  }, [ready]);
  useEffect(() => () => end.current?.("gone"), []);
  return useCallback(() => stands.current ? Promise.resolve<WaitEnd>("ready") : new Promise<WaitEnd>((resolve) => {
    const timer = setTimeout(() => end.current?.("late"), PICTURE_WAIT_MS);
    end.current = (how) => { clearTimeout(timer); end.current = null; resolve(how); };
  }), []);
}
