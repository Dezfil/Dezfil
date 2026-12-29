"use client";

import { useEffect, useRef, useState } from "react";

/** Whether the words are painted clipped inside the box that shows them.
 * `scrollWidth` and `clientWidth` are whole pixels, so words over their
 * slot by a fraction, or by one pixel, read as fitting while the browser
 * paints the ellipsis. A range over the
 * words reports their laid-out width unrounded, and the box reports its
 * own; anything above a float's noise is a clip. The rounded pair stays
 * as the fallback where no range can measure. */
function wordsClipped(el: HTMLSpanElement): boolean {
  const range = typeof document !== "undefined" && typeof document.createRange === "function" ? document.createRange() : null;
  if (range) {
    range.selectNodeContents(el);
    if (range.getBoundingClientRect().width - el.getBoundingClientRect().width > 0.05) return true;
  }
  return el.scrollWidth > el.clientWidth;
}

/** True while the words are painted clipped. Measured from the rendered
 * element, so a wider pane or shorter words end it, and measured again
 * when the fonts settle: the width of text is font-shaped, and a face
 * arriving under `font-display: swap` changes the words without changing
 * the box a resize observation watches (the legend's width rule does the
 * same). */
export function useCutWords(deps: unknown[]): [React.RefObject<HTMLSpanElement | null>, boolean] {
  const words = useRef<HTMLSpanElement | null>(null);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const el = words.current;
    if (!el) return;
    let stale = false;
    const measure = () => { if (!stale && words.current) setCut(wordsClipped(words.current)); };
    measure();
    void document.fonts?.ready?.then(measure);
    if (typeof ResizeObserver === "undefined") return () => { stale = true; };
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    return () => { stale = true; sizes.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [words, cut];
}
