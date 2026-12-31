"use client";

import { useMemo } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { LayerRenderData } from "@/lib/layer-service";
import { effectiveStyle } from "@/lib/viz";
import { legendLabelsOf } from "@/lib/style/legend-keys";
import { orderForLegend } from "@/lib/style/legend-order";
import type { NamedStyle } from "../map/LegendPanel";
import type { LegendLiveText } from "./LegendTab";
import type { AppearanceDraft } from "./builder-shell-state";
import { layerUnavailable } from "./layer-failure";
import { draftedStyle } from "./style-draft";

/**
 * The builder's legend inputs, out of `MapBuilder.tsx` (at-touch
 * decomposition slice): the same assembly the builder always made —
 * live text overrides and appearance drafts folded over the stored
 * layers — now carrying each layer's rendered geometry, which the
 * constant-row swatch needs to tell stroke from fill.
 */
export function useLegendLayers({
  map,
  sent = map,
  renders,
  legendLive,
  appearanceDrafts,
}: {
  map: MapWithLayers | null;
  /** The same as it was sent last, for Escape in a label. */
  sent?: MapWithLayers | null;
  renders: Record<string, LayerRenderData | undefined>;
  legendLive: Record<string, LegendLiveText>;
  appearanceDrafts: Record<string, AppearanceDraft>;
}): NamedStyle[] {
  return useMemo(
    () =>
      // Legend order: the panel's way by default, the stored arrangement
      // when the map has one.
      orderForLegend(map?.layers ?? [], map?.legendOrder).map((l) => {
        const live = legendLive[l.id];
        const appearance = appearanceDrafts[l.id];
        const viz = appearance?.viz ?? l.viz;
        const render = renders[l.id];
        const sentLayer = sent?.layers.find((each) => each.id === l.id);
        return {
          id: l.id,
          name: l.name,
          style: effectiveStyle(draftedStyle(l.style, appearance), viz),
          visible: l.visible,
          unavailable: layerUnavailable(render),
          inLegend: l.inLegend,
          viz,
          geometryType: render?.ok ? (render.geometryType ?? null) : null,
          intervals: render?.intervalFields,
          legendTitle:
            live?.legendTitle !== undefined ? live.legendTitle : l.legendTitle,
          legendLabelsByKey:
            live?.legendLabelsByKey !== undefined
              ? live.legendLabelsByKey
              : legendLabelsOf(l),
          sentLabels: sentLayer && legendLabelsOf(sentLayer),
          legendAttrs:
            live?.legendAttrs !== undefined ? live.legendAttrs : l.legendAttrs,
        };
      }),
    [map, sent, renders, legendLive, appearanceDrafts],
  );
}
