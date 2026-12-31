"use client";

import { useCallback, useEffect, useRef } from "react";

/** How long a picture that was asked for early waits for the map. */
export const PICTURE_WAIT_MS = 30_000;

/** `late`: it did not come in time. `gone`: nobody waits any more. */
export type WaitEnd = "ready" | "late" | "gone";

/** Waits until something is ready. One wait at a time; it ends with whatever
 * asked for it. */
export function usePictureWait(ready: boolean): () => Promise<WaitEnd> {
  const now = useRef(ready);
  const end = useRef<((how: WaitEnd) => void) | null>(null);
  useEffect(() => {
    now.current = ready;
    if (ready) end.current?.("ready");
  }, [ready]);
  useEffect(() => () => end.current?.("gone"), []);
  return useCallback(() => now.current ? Promise.resolve<WaitEnd>("ready") : new Promise<WaitEnd>((resolve) => {
    const timer = setTimeout(() => end.current?.("late"), PICTURE_WAIT_MS);
    end.current = (how) => { clearTimeout(timer); end.current = null; resolve(how); };
  }), []);
}
