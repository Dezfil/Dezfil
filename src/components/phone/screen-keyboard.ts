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
/** Less than this over the keyboard holds one line of text and its buttons. */
const LOW = 300;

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
 * `--phone-covered`, so that no button is under the keys. */
export function useScreenKeyboard(on: boolean): void {
  useLayoutEffect(() => {
    const seen = on ? window.visualViewport : null;
    if (!seen) return;
    const { body } = document;
    const measure = () => {
      const { top, bottom, low } = coveredRoom(pageSize().height, seen);
      body.style.setProperty("--phone-shifted", `${top}px`);
      body.style.setProperty("--phone-covered", `${bottom}px`);
      body.toggleAttribute("data-phone-low", low);
    };
    measure();
    seen.addEventListener("resize", measure);
    seen.addEventListener("scroll", measure);
    return () => {
      seen.removeEventListener("resize", measure);
      seen.removeEventListener("scroll", measure);
      for (const name of ["--phone-shifted", "--phone-covered"]) body.style.removeProperty(name);
      body.removeAttribute("data-phone-low");
    };
  }, [on]);
}
