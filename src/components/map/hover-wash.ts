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

const where = ({ layer, index, object, ...info }: PickingInfo): string => {
  const tile = (info as { tile?: { index: { x: number; y: number; z: number } } }).tile?.index;
  return [layer?.id, (object as { id?: unknown } | undefined)?.id ?? index, tile?.z, tile?.x, tile?.y].join(" ");
};

/** Keeps the wash off the clicked place, told of every place under the
 * pointer. Deck washes a place once, as the pointer reaches it, so it is
 * taken off once, and laid on again should the pop-up close meanwhile. */
export function washKeeper() {
  let bare: string | null = null;
  return {
    under(info: PickingInfo, clicked: boolean) {
      const at = info.object ? where(info) : null;
      if (clicked) {
        if (bare === at) return;
        bare = at;
        info.layer?.updateAutoHighlight({ ...info, picked: false, color: null, object: null });
      } else {
        if (bare !== null && bare === at) info.layer?.updateAutoHighlight(info);
        bare = null;
      }
    },
  };
}
