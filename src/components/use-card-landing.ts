"use client";

import { useCallback, useEffect, useRef } from "react";
import { cardDeletes, landAfterRemoval } from "./card-focus";

/**
 * Where focus goes once an item that was deleted from a dialog has left its
 * list. The dialog hands focus back to the button that opened it, and that
 * button left with its item. So the page's deletes are noted as they stand
 * before the list removes the item, and once the dialog has closed and the
 * list has redrawn without it, focus moves to the next item's delete, else the
 * previous one's, else the list's heading.
 */
export function useCardLanding(dialogOpen: boolean): (opener: HTMLElement) => void {
  const landing = useRef<{ opener: HTMLElement; peers: HTMLElement[] } | null>(null);
  useEffect(() => {
    const pending = landing.current;
    if (!pending || dialogOpen) return;
    landing.current = null;
    if (!pending.opener.isConnected) landAfterRemoval(pending.opener, pending.peers);
  }, [dialogOpen]);
  return useCallback((opener: HTMLElement) => {
    landing.current = { opener, peers: cardDeletes() };
  }, []);
}
