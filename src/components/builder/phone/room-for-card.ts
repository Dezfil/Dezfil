"use client";

import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from "react";
import { underHandle } from "./sheet-stops";
import type { PhoneSheet } from "./use-phone-sheet";

/** The sheet the assistant's pane is up in on a phone; null while the pane is
 * closed, and everywhere else. */
export const PhoneSheetContext = createContext<PhoneSheet | null>(null);

/**
 * A card that waits for its answer is read before it is answered. Where the
 * sheet's middle stop shows only a part of it, the sheet goes to its highest:
 * as the pane comes up with the card, as the card comes in, and when the phone
 * is turned. Only then, so that a sheet the person has pulled down stays there.
 */
export function useRoomForCard(card: RefObject<HTMLElement | null>) {
  const sheet = useContext(PhoneSheetContext);
  /** The stops it was measured for since the pane came up. */
  const measured = useRef<readonly number[] | null>(null);
  useLayoutEffect(() => {
    if (sheet === null || card.current === null) { measured.current = null; return; }
    // At its lowest it shows no card at all, and was put there by hand.
    if (sheet.at === 0 || measured.current === sheet.stops) return;
    measured.current = sheet.stops;
    const top = sheet.stops.length - 1;
    if (sheet.at < top && heightWith(card.current) > underHandle(sheet.stops[top - 1])) sheet.go(top);
  }, [card, sheet]);
}

/** How high the pane has to be to show the whole card. It may be anything now:
 * the sheet is still coming up. What stands around the conversation keeps its
 * height, and runs over where there is no room for it. */
function heightWith(card: HTMLElement): number {
  const pane = card.closest<HTMLElement>("[data-assistant-pane]")!;
  const transcript = card.closest<HTMLElement>("[data-transcript]")!, panel = transcript.parentElement!;
  const over = panel.getBoundingClientRect().top - pane.getBoundingClientRect().top;
  return over + panel.scrollHeight - transcript.clientHeight + card.offsetHeight;
}
