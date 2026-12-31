"use client";

import { useCallback, useRef } from "react";
import type { Layer } from "@/lib/metadata/maps";
import { isAggregated, type AggregatedViz } from "@/lib/viz";
import type { DocumentSequence } from "../document-sequence";
import type { useBuilderMutations } from "./use-builder-mutations";
import type { useQuerySliderPreview } from "./use-query-slider-preview";

/** The cell size and the height of hex bins and a grid: previewed while they
 * move, and saved on release or when the box is left. */
export function useAggregationCommit({ sequence, heldLayer, patchLayer, preview, end, settle }: {
  sequence: DocumentSequence;
  /** The layer as this page holds it, with what is still on its way. */
  heldLayer: (layerId: string) => Layer | undefined;
  patchLayer: ReturnType<typeof useBuilderMutations>["patchLayer"];
  preview: ReturnType<typeof useQuerySliderPreview>["preview"];
  end: (layerId: string) => void;
  settle: (layerId: string) => void;
}) {
  const versionRef = useRef<Record<string, number>>({});

  const previewAggregationViz = useCallback((layer: Layer, viz: AggregatedViz) => {
    versionRef.current[layer.id] = (versionRef.current[layer.id] ?? 0) + 1;
    preview(layer, viz, layer.filters);
  }, [preview]);

  const commitAggregationViz = useCallback(async (layerId: string, draft: AggregatedViz): Promise<boolean> => {
    const version = versionRef.current[layerId] ?? 0;
    const current = heldLayer(layerId)?.viz;
    if (!current || current.type !== draft.type || !isAggregated(current)) {
      if (versionRef.current[layerId] === version) end(layerId);
      return false;
    }
    // Both aggregations share one continuous cell size; the
    // elevation rides the same commit lane. A height-only change
    // keeps the fill — the color distribution didn't move — while a
    // cell change still drops it for reclassification.
    const cellChanged = current.cellKm !== draft.cellKm;
    const elevationChanged =
      JSON.stringify(current.elevation ?? null) !==
      JSON.stringify(draft.elevation ?? null);
    const unchanged = !cellChanged && !elevationChanged;
    const next: AggregatedViz = { ...current, cellKm: draft.cellKm };
    if (draft.elevation !== undefined) next.elevation = draft.elevation;
    else delete next.elevation;
    if (cellChanged) delete next.fill;
    const updated = unchanged
      ? heldLayer(layerId) ?? null
      : await patchLayer(layerId, { viz: next }, { separateHistoryStep: true });
    if (sequence.stale) return false;
    if (versionRef.current[layerId] === version) {
      if (updated && !unchanged) settle(layerId);
      else end(layerId);
    }
    return updated !== null;
  }, [heldLayer, patchLayer, sequence, end, settle]);

  return { previewAggregationViz, commitAggregationViz };
}
