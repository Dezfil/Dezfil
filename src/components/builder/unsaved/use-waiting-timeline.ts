"use client";

import { useCallback, useState } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { useReaderWindow } from "../../reader/use-reader-window";
import type { TimelineBarState } from "../use-timeline";

/** The docked timeline of a map that takes no more changes. It still moves,
 * in this page alone, as a reader's does: neither its window nor its speed is
 * a change that a reload would drop. `saved` is the map as the server last
 * answered with it, and null as long as the map takes changes. */
export function useWaitingTimeline(map: MapWithLayers | null, saved: MapWithLayers | null) {
  const { map: timed, asked, leaveAt } = useReaderWindow(map, saved ?? map);
  const [speed, setSpeed] = useState<number | null>(null);
  const waits = saved !== null;
  const strip = useCallback((bar: TimelineBarState | null): TimelineBarState | null =>
    waits && bar ? { ...bar, speed: speed ?? bar.speed, onSettle: async (win) => leaveAt(bar.extent)(win), onSpeed: setSpeed } : bar, [waits, speed, leaveAt]);
  return { timed, asked: waits ? asked : undefined, strip };
}
