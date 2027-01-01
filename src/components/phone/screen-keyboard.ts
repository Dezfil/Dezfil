"use client";

import { useLayoutEffect } from "react";
import { pageSize } from "../viewer/small-screen";

export interface CoveredRoom {
  /** How far the page is pushed up under the screen's top edge. */
  top: number;
  /** What the keyboard covers at the foot. */
  bottom: number;
  /** Little is left between the two. */
  low: boolean;
}

const NOTHING: CoveredRoom = { top: 0, bottom: 0, low: false };
/** Less than this over the keyboard has no room for the row at the top with its
 * air, 74 pixels, and the 250 that a card needs for what one types in. */
const LOW = 324;

/**
 * What a phone's own keyboard covers. The page does not get smaller for it:
 * only the part that is seen does. A pinch also makes that part smaller, and
 * nothing is covered then.
 */
export function coveredRoom(pageHeight: number, seen: { height: number; offsetTop: number; scale: number } | null | undefined): CoveredRoom {
  if (!seen || seen.scale > 1.01) return NOTHING;
  const top = Math.max(0, Math.round(seen.offsetTop));
  const bottom = Math.max(0, Math.round(pageHeight - seen.offsetTop - seen.height));
  return { top, bottom, low: bottom > 0 && seen.height < LOW };
}

/** Keeps the page's room over the keyboard: the page's parts end above
 * `--phone-covered`, so that no button is under the keys. While they are up
 * the page says so, for a part that must not glide to its new place, and
 * `onCovered` is told each time they take another height. */
export function useScreenKeyboard(on: boolean, onCovered?: () => void): void {
  useLayoutEffect(() => {
    const seen = on ? window.visualViewport : null;
    if (!seen) return;
    const { body } = document;
    let covered = 0;
    const measure = () => {
      const { top, bottom, low } = coveredRoom(pageSize().height, seen);
      body.style.setProperty("--phone-shifted", `${top}px`);
      body.style.setProperty("--phone-covered", `${bottom}px`);
      body.toggleAttribute("data-phone-low", low);
      body.toggleAttribute("data-phone-keys", bottom > 0);
      if (bottom > 0 && bottom !== covered) onCovered?.();
      covered = bottom;
    };
    measure();
    seen.addEventListener("resize", measure);
    seen.addEventListener("scroll", measure);
    return () => {
      seen.removeEventListener("resize", measure);
      seen.removeEventListener("scroll", measure);
      for (const name of ["--phone-shifted", "--phone-covered"]) body.style.removeProperty(name);
      for (const name of ["data-phone-low", "data-phone-keys"]) body.removeAttribute(name);
    };
  }, [on, onCovered]);
}
