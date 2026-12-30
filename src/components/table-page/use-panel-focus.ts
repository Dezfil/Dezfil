"use client";

import { useEffect, useRef } from "react";
import { focusForNow, handFocusBack } from "../ui/focus-for-now";

/** The focus stood on something that has left the page. */
function lost(): boolean {
  const held = document.activeElement;
  return held === null || held === document.body || !held.isConnected;
}

/**
 * The keyboard follows the Set geometry panel. The button that opens it is
 * taken off the page, so without this the focus would stand nowhere: it goes
 * into the panel with the press, back to the button after Cancel, and to the
 * table's name after Apply, where that button is not coming back.
 */
export function usePanelFocus({ phase, applying }: { phase: "closed" | "opening" | "open"; applying: boolean }, pressed: string | null): void {
  const last = useRef({ phase, applying });
  useEffect(() => {
    const before = last.current;
    last.current = { phase, applying };
    if (before.phase === "closed" && phase !== "closed" && pressed !== null) {
      const panel = document.querySelector<HTMLElement>("[data-set-geometry-panel]");
      if (panel) focusForNow(panel);
    } else if (before.phase !== "closed" && phase === "closed" && lost()) {
      handFocusBack(before.applying || pressed === null ? null : document.querySelector<HTMLElement>(`[data-set-geometry-door="${pressed}"]`));
    }
  }, [phase, applying, pressed]);
}
