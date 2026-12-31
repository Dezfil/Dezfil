"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/** Whether the controls in a region are off, from when `waits` says why. What
 * a person is in the middle of there is finished first, so that it counts as
 * one of the changes that are not saved: a slider or a tile is let go, and a
 * value that is being typed is handed in. `fields` says which ones are part
 * of the document, where the region has others. */
export function useHeld(waits: string | null, region: RefObject<HTMLElement | null>, fields = "input,textarea,select"): boolean {
  const pressed = useRef(false), waiting = waits !== null;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const down = (event: Event) => { pressed.current = !!region.current?.contains(event.target as Node); };
    const up = () => { pressed.current = false; };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, [region]);
  useEffect(() => {
    if (!waiting) return;
    let later: ReturnType<typeof setTimeout>;
    const hold = () => {
      const at = document.activeElement as HTMLElement | null;
      if (at?.matches(fields) && region.current?.contains(at)) at.blur();
      setHeld(true);
    };
    // What the control makes of its release comes first.
    const soon = () => { later = setTimeout(hold, 0); };
    if (pressed.current) for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, soon, { once: true });
    else soon();
    return () => {
      clearTimeout(later);
      for (const end of ["pointerup", "pointercancel"]) window.removeEventListener(end, soon);
    };
  }, [region, waiting, fields]);
  return held && waiting;
}
