"use client";

import { useEffect } from "react";
import { SESSION_STORAGE_KEY, sweepTypedText } from "./private-state";

/**
 * On every page of the app, also one that nobody signs in for: text that was
 * typed in a map and is kept in this tab goes when the session it was typed in
 * is over, whichever tab ended it (typed-text.ts). The workspace's own guard
 * does the same and more (private-workspace.ts), but a published map, an entry
 * page or a wrong address has none, and the tab may stand on one of those.
 */
export function KeptTextWatch() {
  useEffect(() => {
    const elsewhere = (event: StorageEvent) => { if (event.key === null || event.key === SESSION_STORAGE_KEY) sweepTypedText(); };
    const again = (event: PageTransitionEvent) => { if (event.persisted) sweepTypedText(); };
    sweepTypedText();
    window.addEventListener("storage", elsewhere);
    window.addEventListener("pageshow", again);
    return () => {
      window.removeEventListener("storage", elsewhere);
      window.removeEventListener("pageshow", again);
    };
  }, []);
  return null;
}
