"use client";

import { useEffect, useRef } from "react";
import type { PublishedTimeline } from "@/lib/publish/publish-service";
import { columnWords } from "@/lib/style/field-name";
import { timeToMs, type TimeWindowMs } from "@/lib/time";
import { TimelineBar } from "../map/TimelineBar";
import { settledWindow } from "./published-window";

/**
 * The time strip of a published page: scrub, play and speed work for the
 * reader and nothing of it is saved. A page that changes its layout while
 * the strip plays takes the strip down and puts another up, so the window
 * it had reached is handed over as it goes: the map shows that one, and the
 * new strip must say the same.
 */
export function ViewerTimeline({
  timeline,
  window,
  speed,
  onWindow,
  onSettle,
  onSpeed,
}: {
  timeline: PublishedTimeline;
  /** The window the reader left; open ends mean the extent's edge. */
  window: TimeWindowMs;
  speed: number;
  /** Every move of the window, for the map alone. */
  onWindow: (win: TimeWindowMs) => void;
  onSettle: (win: TimeWindowMs) => void;
  onSpeed: (speed: number) => void;
}) {
  const extent: [number, number] = [timeToMs(timeline.extent.min), timeToMs(timeline.extent.max)];
  // A window still on its way when the strip is taken down.
  const moving = useRef<TimeWindowMs | null>(null);
  const settle = useRef(onSettle);
  useEffect(() => {
    settle.current = onSettle;
  }, [onSettle]);
  useEffect(
    () => () => {
      if (moving.current) settle.current(moving.current);
    },
    [],
  );

  return (
    <TimelineBar
      title={columnWords(timeline.field)}
      extent={extent}
      days={timeline.wholeDays}
      bins={timeline.bins}
      window={window}
      speed={speed}
      onWindow={(win) => {
        moving.current = settledWindow(win, extent);
        onWindow(win);
      }}
      onSettle={(win) => {
        moving.current = null;
        onSettle(settledWindow(win, extent));
      }}
      onSpeed={onSpeed}
    />
  );
}
