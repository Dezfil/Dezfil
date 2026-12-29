import type { PickingInfo } from "@deck.gl/core";
import type { MapLibreOverlay } from "@deck.gl/maplibre";
import type * as maplibregl from "@/lib/maplibre";

/**
 * The green wash deck lays on whatever the pointer is over. Deck puts it on
 * and takes it off by itself as the pointer goes from one place to another;
 * here is what it leaves out: the clicked place, whose color has to stay the
 * one its legend explains, and a pointer that left the map.
 */
export const HOVER_WASH = {
  autoHighlight: true,
  highlightColor: [95, 227, 171, 90],
};

/**
 * Deck answers a pointer that left by asking what lies at -1, -1. No view
 * holds that point, so it asks nothing, tells no layer, and the last place
 * stays green. A hair inside of it still counts as the map's first pixel and
 * is off the picture that is read, so nothing is found there: every layer is
 * told, and deck forgets what the pointer was on.
 */
export const JUST_OFF_THE_MAP = { x: -0.99, y: 0 };

/** Ends the pointer's visit: no wash, nothing under the pointer. */
export function endHover(overlay: MapLibreOverlay | null): void {
  (overlay as unknown as { _deck?: { _onPointerMove?: (event: unknown) => void } } | null)
    ?._deck?._onPointerMove?.({ type: "pointermove", offsetCenter: JUST_OFF_THE_MAP });
}

/** Ends it whenever the pointer leaves the map. Bound after the overlay, so
 * that deck's own answer, which finds nothing, comes first. */
export function endHoverOnLeaving(instance: maplibregl.Map, overlay: MapLibreOverlay): () => void {
  const left = () => endHover(overlay);
  instance.on("mouseout", left);
  return () => { instance.off("mouseout", left); };
}

/** Takes the wash off the clicked place. Deck lays it anew at every move of
 * the pointer, also within one place, just before it tells of the move: so it
 * is taken off at every move, before anything of it is drawn. */
export function takeWashOff(info: PickingInfo): void {
  info.layer?.updateAutoHighlight({ ...info, picked: false, color: null, object: null });
}
