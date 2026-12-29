"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Layer as DeckLayer } from "@deck.gl/core";
import type { MapLibreOverlay } from "@deck.gl/maplibre";
import type { ClusterBubble } from "@/lib/cluster";
import type { LiveDim } from "@/lib/live-filters";
import type { LabelTone } from "@/lib/style/label-recipe";
import type { PinnedPopup } from "./canvas-pointer";
import { showsPlace, tilesOnMap } from "./clicked-place";
import { endHover } from "./hover-wash";
import type { RenderedLayer } from "./MapCanvas";
import { markLayers } from "./mark-layers";
import { placeMark, staysInRange } from "./place-mark";

/**
 * The one way the canvas hands its layers to deck: with the mark of the
 * place an open pop-up describes over them. The mark is no part of the
 * canvas's own layers, so what counts those, for a picture of the map or its
 * readiness, never sees it. It is worked out anew when the place, its layer
 * or the tiles change; a slider or the timeline only shows or hides it.
 */
export function usePlaceMark({ overlayRef, deckLayersRef, layersRef, liveFiltersRef, liveRangesRef, pinned, pinnedRef, markScaleRef, tone }: {
  overlayRef: RefObject<MapLibreOverlay | null>;
  /** The canvas's own layers, as last built. */
  deckLayersRef: RefObject<DeckLayer[]>;
  layersRef: RefObject<RenderedLayer[]>;
  /** The live dimensions by layer, and their ranges at this moment. */
  liveFiltersRef: RefObject<Record<string, LiveDim[]>>;
  liveRangesRef: RefObject<Record<string, [number, number][]>>;
  pinned: PinnedPopup | null;
  pinnedRef: RefObject<PinnedPopup | null>;
  markScaleRef: RefObject<number>;
  tone: LabelTone;
}) {
  const toneRef = useRef(tone);
  const drawnRef = useRef<{ from: unknown[]; layers: DeckLayer[] } | null>(null);
  // How often the clicked place's tiles have come or gone.
  const [tiles, setTiles] = useState(0);
  const tilesRef = useRef(tiles);

  const mark = useCallback((): DeckLayer[] => {
    const place = pinnedRef.current?.place;
    const layer = place && layersRef.current.find(({ id }) => id === place.owner);
    if (!place || !layer || !showsPlace(layer, place)) {
      drawnRef.current = null;
      return [];
    }
    // The points a cluster layer draws by themselves at this zoom.
    const bubbles = layer.viz?.type === "cluster"
      ? (deckLayersRef.current.find(({ id }) => id === `${layer.id}:cluster`)?.props as { data?: ClusterBubble[] } | undefined)?.data
      : undefined;
    const from = [place, layer, bubbles, tilesRef.current, markScaleRef.current, toneRef.current];
    if (!drawnRef.current || drawnRef.current.from.some((one, i) => one !== from[i])) {
      const alone = !!bubbles?.some((bubble) => bubble.clusterId === null && bubble.properties === place.properties);
      const tiles = place.tile ? tilesOnMap(overlayRef.current, layer.id) : [];
      const mark = placeMark(place, layer, { markScale: markScaleRef.current, tone: toneRef.current, alone, tiles });
      drawnRef.current = { from, layers: markLayers(mark, markScaleRef.current) };
    }
    // A cluster layer counts only what is in range, so its points are out of
    // its bubbles already.
    const visible = bubbles !== undefined || staysInRange(place, liveFiltersRef.current[layer.id], liveRangesRef.current[layer.id]);
    // A copy keeps the data, which deck then has no need to load again.
    return drawnRef.current.layers.map((one) => one.clone({ visible }) as DeckLayer);
  }, [deckLayersRef, layersRef, liveFiltersRef, liveRangesRef, markScaleRef, overlayRef, pinnedRef]);

  /** Draws these layers, with the mark over them. */
  const draw = useCallback((next: DeckLayer[]) => {
    deckLayersRef.current = next;
    overlayRef.current?.setProps({ layers: [...next, ...mark()] });
  }, [deckLayersRef, mark, overlayRef]);

  const place = pinned?.place ?? null;
  const lastRef = useRef(place);
  useEffect(() => {
    toneRef.current = tone;
    tilesRef.current = tiles;
    const before = lastRef.current;
    lastRef.current = place;
    // The wash is laid by a feature's row, and new data may have put the
    // clicked place in the row that was under the pointer.
    if (before && place && before !== place && before.owner === place.owner && before.source !== place.source) endHover(overlayRef.current);
    if (before || place) draw(deckLayersRef.current);
  }, [deckLayersRef, draw, overlayRef, place, tiles, tone]);

  /** A layer's tiles have come or gone: its place may have more parts now. */
  const onTiles = useCallback((layerId: string) => {
    if (pinnedRef.current?.place.owner === layerId) setTiles((count) => count + 1);
  }, [pinnedRef]);

  return { draw, onTiles };
}
