"use client";

import { useCallback, useState, type ReactNode } from "react";
import { useCardLanding } from "./use-card-landing";

/**
 * How the Data, Maps, Workflows and Projects pages delete: the bin on a card
 * opens a question about that card's item, and nothing goes before it is
 * answered. Escape, Cancel and a press beside it take the question back, and
 * the focus returns to the bin. Once the item is gone, it moves on to the next
 * item's bin, else the previous one's, else the list's heading.
 */
export function useDeleteQuestion<Item>(
  /** The question about an item. `gone` is told that it was deleted, before
   * the list lets go of it. */
  question: (item: Item, answer: { close: () => void; gone: () => void }) => ReactNode,
): {
  /** Opens the question about an item, from the bin pressed. */
  ask: (item: Item, bin: HTMLElement) => void;
  /** The question while it is open. */
  dialog: ReactNode;
} {
  const [asking, setAsking] = useState<{ item: Item; bin: HTMLElement } | null>(null);
  const landFrom = useCardLanding(asking !== null);
  const ask = useCallback((item: Item, bin: HTMLElement) => {
    // Where the focus returns to: a browser need not focus a button that is clicked.
    bin.focus();
    setAsking({ item, bin });
  }, []);
  const close = () => setAsking(null);
  const dialog = asking && question(asking.item, { close, gone: () => { landFrom(asking.bin); close(); } });
  return { ask, dialog };
}
