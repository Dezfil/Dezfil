"use client";

import { useCallback, useEffect, useState } from "react";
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

/** Told that a layer's tiles from this address are on the map, and which
 * drawings they were made from. */
export type TilesShown = (layerId: string, url: string, drawings: LayerRenderData["drawings"]) => void;
/** Told that a tile of those an answer named has failed for good. */
export type TilesFailed = (render: LayerRenderData) => void;

/** A hidden layer loads no tiles, and neither does a canvas that could not
 * start: nothing more of them will come, so the host is told at once. */
export function useTilesNotComing(
  layers: readonly Pick<RenderedLayer, "visible" | "tiles">[],
  canvasFailed: boolean,
): void {
  useEffect(() => {
    for (const { visible, tiles } of layers) if (canvasFailed || !visible) tiles?.onShown?.();
  }, [layers, canvasFailed]);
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
