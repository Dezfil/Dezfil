"use client";

import { useMemo, useState } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { timeToMs, type TimeWindowMs } from "@/lib/time";
import type { LayerFilter } from "@/lib/viz";
import { movedWindow, settledWindow } from "../viewer/published-window";

/**
 * The window a signed-in reader leaves a map's docked timeline at. It stays in
 * their browser: the map they see is a copy whose docked layer carries it in
 * the place of the window the author stored, and the cards are asked for under
 * it. The builder's own strip goes the same way on a map that takes no more
 * changes, whose window can differ from the one the server `knows`.
 */
export function useReaderWindow<M extends MapWithLayers | null>(stored: M, knows: MapWithLayers | null = stored) {
  const [left, setLeft] = useState<TimeWindowMs | null>(null);
  return useMemo(() => {
    const docked = stored && dockedFilter(stored), there = knows && dockedFilter(knows);
    const moved = docked ? movedWindow({ window: docked.filter }, left) : undefined;
    return {
      /** The map as the reader has it. */
      map: (stored && docked && moved ? withFilter(stored, docked, { ...docked.filter, ...moved }) : stored) as M,
      /** The window as a request carries it; nothing while it is the stored one. */
      asked: docked && there ? movedWindow({ window: there.filter }, left ?? opened(docked.filter)) : undefined,
      /** Where the strip was let go of, over the time it spans. */
      leaveAt: (extent: [number, number]) => (win: [number, number]) => {
        setLeft(settledWindow(win, extent));
        return true;
      },
    };
  }, [stored, knows, left]);
}

type TimeFilter = Extract<LayerFilter, { kind: "timerange" }>;
const opened = ({ min, max }: TimeFilter): TimeWindowMs => [min === null ? null : timeToMs(min), max === null ? null : timeToMs(max)];
interface Docked { layerId: string; filter: TimeFilter }

/** The stored window the map's timeline moves: the first time filter on the
 * docked field, which is the one the strip and the server take. */
function dockedFilter(map: MapWithLayers): Docked | null {
  const dock = map.timeline;
  const filter = map.layers.find((l) => l.id === dock?.layerId)?.filters
    .find((f): f is TimeFilter => f.kind === "timerange" && f.field === dock?.field);
  return dock && filter ? { layerId: dock.layerId, filter } : null;
}

const withFilter = (map: MapWithLayers, { layerId, filter }: Docked, next: TimeFilter): MapWithLayers => ({
  ...map,
  layers: map.layers.map((l) => (l.id === layerId ? { ...l, filters: l.filters.map((f) => (f === filter ? next : f)) } : l)),
});
