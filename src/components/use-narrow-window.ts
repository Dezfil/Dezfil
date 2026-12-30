"use client";

import { useSyncExternalStore } from "react";

/** The width at which a page's head changes in its stylesheet, asked by the
 * same query, so that what is drawn and how it is laid out change as one. */
export const NARROW_WINDOW = "(max-width: 700px)";

const query = (): MediaQueryList | null => (typeof window.matchMedia === "function" ? window.matchMedia(NARROW_WINDOW) : null);

function subscribe(changed: () => void): () => void {
  const narrow = query();
  narrow?.addEventListener("change", changed);
  return () => narrow?.removeEventListener("change", changed);
}

/** Whether the window is as narrow as a phone's, kept as it is resized or
 * turned. The server draws the wide form. */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(subscribe, () => query()?.matches ?? false, () => false);
}
