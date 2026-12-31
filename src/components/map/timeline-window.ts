/**
 * The arithmetic of the docked timeline's window: where an arrow key or a
 * drag of the whole window leaves its two ends.
 *
 * An end that comes back to the edge of the time lands on the edge itself.
 * The window is stored in whole seconds and a step is a hundredth of the
 * extent, so as many steps back as forth end just short of it, and an end
 * short of the edge leaves out the rows that lie on it.
 *
 * On a column of days the ends stand at midnights alone: `unit` is the day,
 * and nothing smaller is a step or a width. Elsewhere it is 0.
 */

export type Window = [number, number];

/** One press of an arrow key moves an end by this share of the extent. */
const STEPS = 100;

/** The window never gets narrower than this share of the extent. */
const NARROWEST = 200;

/** Pressing play on a full-extent window sweeps this fraction of it: narrow
 * enough that the sweep visibly moves data frame to frame. */
const SLICES = 20;

export const narrowest = ([from, to]: Window, unit = 0): number => unit || Math.max(to - from, 1) / NARROWEST;

/** The nearest place an end can stand at. */
const placed = (at: number, unit: number): number => (unit ? Math.round(at / unit) * unit : at);

/** The share of the extent that a window over all of it starts to play with. */
export const slice = ([from, to]: Window, unit = 0): number => Math.max(placed((to - from) / SLICES, unit), unit);

/** Where a window stands that plays: at the last place it has come to. */
export const reached = (at: number, unit = 0): number => (unit ? Math.floor(at / unit) * unit : at);

/** The window with one end dragged by `by`, inside the extent and never
 * narrower than it can be. */
export function pulled([lo, hi]: Window, end: "lo" | "hi", by: number, extent: Window, unit = 0): Window {
  const [from, to] = extent, least = narrowest(extent, unit);
  const at = placed(Math.min(Math.max((end === "lo" ? lo : hi) + by, from), to), unit);
  return end === "lo" ? [Math.min(at, hi - least), hi] : [lo, Math.max(at, lo + least)];
}

/** The window after one arrow key on one of its ends: a step along, and onto
 * the extent's edge where less than half a step would be left to it. */
export function nudged(window: Window, end: "lo" | "hi", way: 1 | -1, extent: Window, unit = 0): Window {
  const [from, to] = extent;
  const [lo, hi] = window;
  const step = Math.max(placed(Math.max(to - from, 1) / STEPS, unit), unit);
  const along = (end === "lo" ? lo : hi) + way * step;
  const landed = way > 0 && to - along < step / 2 ? to : way < 0 && along - from < step / 2 ? from : along;
  const least = narrowest(extent, unit);
  return end === "lo" ? [Math.min(landed, hi - least), hi] : [lo, Math.max(landed, lo + least)];
}

/** The whole window moved by `by`, held inside the extent at its width. */
export function slid(window: Window, by: number, extent: Window, unit = 0): Window {
  const [from, to] = extent;
  const width = window[1] - window[0];
  const lo = Math.max(placed(window[0] + by, unit), from);
  // Its end is the edge, not a start plus a width that rounds to just short of it.
  return lo + width >= to ? [Math.max(to - width, from), to] : [lo, lo + width];
}
