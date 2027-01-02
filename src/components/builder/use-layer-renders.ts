"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Bounds } from "@/lib/geo-bounds";
import { rowsChanged } from "./filters/rows-changed";
import type { LayerSeeds } from "../map-ahead";
import { beingMade, fetchLayerRender, renderBounds } from "./render-data";
import { RenderOrder, type Renders } from "./render-order";

/** Ask again for every listed layer's render, as one replacement: what is
 * shown then, which may be newer than what it was answered, or null when it
 * was cancelled or a later replacement overtook it. A seed answers for the layers it holds without a request, now or once
 * it is there. `asTheyCome` shows each answer by itself: for a map that
 * opens, where no drawing stands that the rest would have to match. */
export type ReplaceRenders = (
  layerIds: readonly string[],
  options?: { seed?: LayerSeeds; cancelled?: () => boolean; asTheyCome?: boolean },
) => Promise<Renders | null>;

/**
 * The builder's render answers, kept beside MapBuilder instead of inside it:
 * the shown set, the three ways it changes (one layer asks again, the whole
 * map is replaced, a layer leaves) and the tile poll. Every write passes the
 * one ordering rule in render-order.ts, and nothing else can write: the set
 * is returned for reading only.
 *
 * A layer whose tiles are still being made does not say where it lies.
 * `whenPlaced` tells once, when none is being made any more. A replacement that
 * brings a new layer forgets who asked: it frames the map itself.
 */
export function useLayerRenders() {
  const order = useMemo(() => new RenderOrder(), []);
  const [renders, setRenders] = useState<Renders>({});
  const rendersRef = useRef<Renders>({});
  const show = useCallback((next: Renders) => {
    if (next === rendersRef.current) return;
    rendersRef.current = next;
    setRenders(next);
  }, []);

  const placedRef = useRef<((bounds: Bounds) => void) | null>(null);
  const whenPlaced = useCallback((tell: (bounds: Bounds) => void) => { placedRef.current = tell; }, []);

  /** Shows a set of answers, and tells where they lie once all are there. */
  const settle = useCallback((next: Renders) => {
    show(next);
    const tell = placedRef.current, all = Object.values(next);
    if (!tell || all.some(beingMade)) return;
    placedRef.current = null;
    const bounds = renderBounds(all);
    if (bounds) tell(bounds);
  }, [show]);

  const refreshLayer = useCallback(async (layerId: string) => {
    const ticket = order.request(layerId);
    const data = await fetchLayerRender(layerId);
    const next = order.answer(rendersRef.current, layerId, ticket, data);
    if (next) settle(next);
  }, [order, settle]);

  /** The same for a layer whose rows changed under its query. */
  const rereadRows = useCallback((layerId: string) => {
    rowsChanged(layerId);
    return refreshLayer(layerId);
  }, [refreshLayer]);

  const replaceRenders = useCallback<ReplaceRenders>(async (layerIds, options = {}) => {
    if (layerIds.some((id) => !(id in rendersRef.current))) placedRef.current = null;
    const begun = order.replace(rendersRef.current, layerIds);
    show(begun.shown);
    const entries = await Promise.all(layerIds.map(async (id) => {
      const data = await (options.seed?.[id] ?? fetchLayerRender(id));
      // The replacement goes on: what it settles in the end is this answer.
      const next = options.asTheyCome && !options.cancelled?.() && order.settle(rendersRef.current, begun.ticket, { [id]: data });
      if (next) show(next);
      return [id, data] as const;
    }));
    if (options.cancelled?.()) return null;
    const next = order.settle(rendersRef.current, begun.ticket, Object.fromEntries(entries));
    if (!next) return null;
    settle(next);
    return next;
  }, [order, show, settle]);

  const removeRender = useCallback((layerId: string) => {
    settle(order.remove(rendersRef.current, layerId));
  }, [order, settle]);

  // Tiles prepare in the background: poll a preparing layer's render
  // until it settles into ready (drawn) or failed (errored state).
  useEffect(() => {
    const preparing = Object.values(renders)
      .filter(beingMade)
      .map((r) => r.layerId);
    if (preparing.length === 0) return;
    const timer = setTimeout(() => {
      for (const id of preparing) void refreshLayer(id);
    }, 2500);
    return () => clearTimeout(timer);
  }, [renders, refreshLayer]);

  const shown: { readonly current: Readonly<Renders> } = rendersRef;
  return { renders, rendersRef: shown, refreshLayer, rereadRows, replaceRenders, removeRender, whenPlaced };
}
