"use client";

import { useEffect, useRef, useState } from "react";
import type { PinnedPopup } from "./canvas-pointer";
import type { RenderedLayer } from "./MapCanvas";
import { underPreview } from "../map-preview/under-preview";
import { followPlace, readFromTiles } from "./clicked-place";
import { popupCard } from "./popup-card";

/** How many canvases have a pop-up pinned right now. */
let pinnedCount = 0;

/** Whether a pop-up is pinned on any canvas, readable outside React: the
 * builder's draw mode lets a plain Escape through to close it before the
 * press leaves draw mode. */
export function pinnedPopupOpen(): boolean {
  return pinnedCount > 0;
}

/**
 * The canvas's click-pinned pop-up, out of the map monolith (the at-touch
 * decomposition slice): the card's state, the ref the deck handlers read,
 * Escape to close it, viewer and builder alike, and what becomes of it when
 * the layers change.
 */
export function usePinnedPopup(layers: readonly RenderedLayer[]) {
  const [pinned, setPinned] = useState<PinnedPopup | null>(null);
  const pinnedRef = useRef<PinnedPopup | null>(null);
  useEffect(() => {
    pinnedRef.current = pinned;
  }, [pinned]);

  // A card describes one place: it follows that place through new data and
  // new words for it, and goes when the place does. Checked as the layers
  // arrive, the documented adjust-on-prop-change pattern.
  const [checked, setChecked] = useState(layers);
  if (checked !== layers) {
    setChecked(layers);
    if (pinned) setPinned(followed(pinned, layers));
  }

  const open = pinned !== null;
  useEffect(() => {
    if (!open) return;
    pinnedCount += 1;
    // One pinned on the builder's map stays while a preview lies over it, and
    // one pinned on the preview's takes the press for itself.
    const onPreview = underPreview();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || underPreview() !== onPreview) return;
      if (onPreview) e.preventDefault();
      setPinned(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      pinnedCount -= 1;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return { pinned, setPinned, pinnedRef };
}

/** The pop-up after a change of the layers, or null once its place is gone.
 * A layer that shows nothing at the moment, as while a slider is dragged,
 * leaves the card's words as they are. */
function followed(pinned: PinnedPopup, layers: readonly RenderedLayer[]): PinnedPopup | null {
  const layer = layers.find(({ id }) => id === pinned.place.owner);
  const place = followPlace(pinned.place, layer);
  if (!layer || !place) return null;
  const card = popupCard(layer, place.properties, readFromTiles(place)) ?? pinned.card;
  return place === pinned.place && JSON.stringify(card) === JSON.stringify(pinned.card) ? pinned : { ...pinned, place, card };
}
