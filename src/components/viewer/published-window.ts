import type { PublishedTimeline } from "@/lib/publish/publish-service";
import { timeToMs, type TimeWindowMs } from "@/lib/time";

/**
 * The window a reader leaves the docked timeline at, between the strip, the
 * map and the server, on a published page and on a map opened signed in. The
 * map draws it and the cards count under it, so both take it in one shape.
 */

/** The window as the strip lets go of it: whole milliseconds, which is as
 * fine as the map compares, and an end at the extent's edge is open, as the
 * builder stores it. */
export function settledWindow(win: [number, number], extent: [number, number]): TimeWindowMs {
  return [win[0] <= extent[0] ? null : Math.round(win[0]), win[1] >= extent[1] ? null : Math.round(win[1])];
}

/** Epoch milliseconds in the form a time filter takes, which names no zone;
 * null stays open-ended. */
export function msToTimeValue(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString().slice(0, 23);
}

/** The reader's window as a request carries it. Nothing while it is the
 * stored one: the server knows that one, to the last digit. An end nobody
 * moved goes as it is stored, so the end of a day stays the end of it. */
export function movedWindow(
  timeline: Pick<PublishedTimeline, "window"> | null | undefined,
  window: TimeWindowMs | null | undefined,
): { min: string | null; max: string | null } | undefined {
  if (!timeline || !window) return undefined;
  const [min, max] = [timeline.window.min, timeline.window.max].map((bound, end) =>
    window[end] === (bound === null ? null : timeToMs(bound)) ? bound : msToTimeValue(window[end]));
  return min === timeline.window.min && max === timeline.window.max ? undefined : { min, max };
}
