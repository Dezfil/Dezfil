import { liveFilters } from "@/lib/live-filters";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { dockedTimelineField } from "@/lib/field-dependencies";

/**
 * Whether the published page receives rows the map does not draw. A range on
 * a number or a time is applied in the reader's browser, so what it hides
 * travels all the same. The timeline's own window is left out: the page
 * offers it for the reader to move.
 */
export function sendsFilteredRows(map: Pick<MapWithLayers, "layers" | "timeline">): boolean {
  return map.layers.some((layer) => {
    if (!layer.visible) return false;
    const docked = dockedTimelineField(layer.id, map.timeline);
    return liveFilters(layer.viz, layer.filters, docked).some(
      (f) => (f.min !== null || f.max !== null) && !(f.kind === "timerange" && f.field === docked),
    );
  });
}
