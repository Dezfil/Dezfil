import type { MapWithLayers } from "@/lib/metadata/maps";
import type { KeptChanges } from "../builder-drafts";
import { drawnOnlyAnew } from "../render-field-refresh";

/**
 * The map as its stage can draw it while a refused change stands on the page.
 * A color or a size needs nothing but the page. A cell size, or a color by a
 * field the features were sent without, needs data the server gives for what
 * is stored alone: such a layer keeps its stored look on the map and in the
 * legend, while the panel shows the change with its mark.
 */
export function asDrawn(map: MapWithLayers | null, kept: KeptChanges | null): MapWithLayers | null {
  if (!map || !kept) return map;
  const refused = new Set(kept.lanes.map((lane) => lane.layerId));
  const stored = new Map(kept.saved.layers.map((layer) => [layer.id, layer]));
  return {
    ...map,
    layers: map.layers.map((layer) => {
      const was = refused.has(layer.id) ? stored.get(layer.id) : undefined;
      return was && drawnOnlyAnew(was, layer, kept.saved) ? { ...layer, viz: was.viz, style: was.style } : layer;
    }),
  };
}
