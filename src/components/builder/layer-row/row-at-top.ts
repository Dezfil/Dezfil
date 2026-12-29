"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { getClientRect, type ClientRect } from "@dnd-kit/core";

/**
 * An open layer's row stands at the top of the panel while the settings under
 * it are scrolled. The stylesheet makes it stand; here is what that asks for
 * beside it: the row covers what runs under it only while it does, a pressed
 * row stays under the pointer, and a row dragged from the top is picked up
 * from there and not from where its card begins.
 */
const scrollerOf = (row: Element) => row.closest('[role="tabpanel"]');
/** The row's place in its card, wherever it stands now. */
const placeOf = (card: Element) => card.getBoundingClientRect().top + card.clientTop;

/** Marks the row while it stands at the top with settings under it. */
export function useRowAtTop(open: boolean): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current, scroller = row && scrollerOf(row);
    if (!open || !scroller || typeof IntersectionObserver === "undefined") return;
    // A row at the very top reaches past an edge one pixel lower.
    const seen = new IntersectionObserver((entries) => {
      const { rootBounds, boundingClientRect, intersectionRatio } = entries[entries.length - 1];
      row.toggleAttribute("data-at-top", rootBounds !== null && intersectionRatio < 1 && boundingClientRect.top <= rootBounds.top);
    }, { root: scroller, rootMargin: "-1px 0px 0px 0px", threshold: [0, 1] });
    seen.observe(row);
    return () => { seen.disconnect(); row.removeAttribute("data-at-top"); };
  }, [open]);
  return ref;
}

/** Keeps a pressed row where it was pressed, while layers over it open or
 * close: without it, closing a long layer from the top of the panel would
 * leave its row far above. Call the answer with the card before the change. */
export function usePressedRowStays(selectedId: string | null): (card: Element) => void {
  const pressed = useRef<{ card: Element; top: number } | null>(null);
  useLayoutEffect(() => {
    const was = pressed.current;
    pressed.current = null;
    const scroller = was && scrollerOf(was.card);
    if (scroller) scroller.scrollTop += placeOf(was.card) - was.top;
  }, [selectedId]);
  return useCallback((card) => {
    const row = card.firstElementChild ?? card;
    pressed.current = { card, top: row.getBoundingClientRect().top };
  }, []);
}

/** How long a press on a row at the top waits for a second one. */
const SECOND_PRESS_MS = 300;

/** Lets a double click on a row at the top name its layer. The first press
 * closes the layer, and without its settings the list is often too short to
 * stay scrolled: another row would be under the pointer by the second press.
 * So there, and only there, the first one waits. By keyboard nothing waits. */
export function useTopRowPress(): (card: Element, presses: number, act: () => void) => void {
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (waiting.current) clearTimeout(waiting.current); }, []);
  return useCallback((card, presses, act) => {
    const row = card.firstElementChild, second = presses > 1 && waiting.current !== null;
    if (waiting.current) clearTimeout(waiting.current);
    waiting.current = null;
    if (second) return;
    if (presses !== 1 || !row?.hasAttribute("data-at-top")) return act();
    waiting.current = setTimeout(() => {
      waiting.current = null;
      if (row.hasAttribute("data-open")) act();
    }, SECOND_PRESS_MS);
  }, []);
}

/** A card as it is picked up: from its row down. What is scrolled away over a
 * row at the top is no part of it, or the dragged copy would float there. */
export function measureFromRow(card: HTMLElement): ClientRect {
  const rect = getClientRect(card, { ignoreTransform: true });
  const row = card.firstElementChild;
  const over = row ? row.getBoundingClientRect().top - placeOf(card) : 0;
  return over > 0 ? { ...rect, top: rect.top + over, height: rect.height - over } : rect;
}
