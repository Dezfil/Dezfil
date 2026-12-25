"use client";

import { useCallback, useState } from "react";
import { useStanding } from "../ui/use-standing";
import type { RenderedLayer } from "../map/MapCanvas";
import type { LayerRenderData } from "./render-data";

/** A layer that draws sooner says nothing: a sign that flashes is noise. */
export const SAID_AFTER_MS = 400;

/**
 * Whether a layer the map should show has nothing on it yet and is still
 * coming: its answer is out, its tiles are being built, or the first tiles
 * in view are loading. A hidden layer and one that failed are not coming,
 * and a layer that has drawn once is not again: what replaces its drawing
 * later stands over the old one.
 */
export function awaitsFirstDrawing(
  layer: Pick<RenderedLayer, "id" | "visible" | "geojson" | "tiles">,
  render: LayerRenderData | undefined,
  drawnTiles: ReadonlySet<string>,
): boolean {
  if (!layer.visible || layer.geojson) return false;
  if (layer.tiles) return !drawnTiles.has(layer.id);
  return !render || (render.ok && render.tiles?.state === "building");
}

/** The layers whose first tiles have drawn, and how the canvas reports one. */
export function useDrawnTiles() {
  const [drawnTiles, setDrawnTiles] = useState<ReadonlySet<string>>(new Set());
  const onTilesDrawn = useCallback((layerId: string) => {
    setDrawnTiles((drawn) => drawn.has(layerId) ? drawn : new Set(drawn).add(layerId));
  }, []);
  return { drawnTiles, onTilesDrawn };
}

/** Whether to say on the map that layers are loading. */
export function useLayersLoading(
  layers: readonly RenderedLayer[],
  renders: Readonly<Record<string, LayerRenderData>>,
  drawnTiles: ReadonlySet<string>,
): boolean {
  const awaited = layers.some((l) => awaitsFirstDrawing(l, renders[l.id], drawnTiles));
  return useStanding(awaited, SAID_AFTER_MS);
}
