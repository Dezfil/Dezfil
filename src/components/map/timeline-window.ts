/**
 * The arithmetic of the docked timeline's window: where an arrow key or a
 * drag of the whole window leaves its two ends.
 *
 * An end that comes back to the edge of the time lands on the edge itself.
 * The window is stored in whole seconds and a step is a hundredth of the
 * extent, so as many steps back as forth end just short of it, and an end
 * short of the edge leaves out the rows that lie on it.
 */

export type Window = [number, number];

/** One press of an arrow key moves an end by this share of the extent. */
const STEPS = 100;

/** The window never gets narrower than this share of the extent. */
const NARROWEST = 200;

export const narrowest = ([from, to]: Window): number => Math.max(to - from, 1) / NARROWEST;

/** The window after one arrow key on one of its ends: a step along, and onto
 * the extent's edge where less than half a step would be left to it. */
export function nudged(window: Window, end: "lo" | "hi", way: 1 | -1, extent: Window): Window {
  const [from, to] = extent;
  const [lo, hi] = window;
  const step = Math.max(to - from, 1) / STEPS;
  const along = (end === "lo" ? lo : hi) + way * step;
  const landed = way > 0 && to - along < step / 2 ? to : way < 0 && along - from < step / 2 ? from : along;
  return end === "lo" ? [Math.min(landed, hi - narrowest(extent)), hi] : [lo, Math.max(landed, lo + narrowest(extent))];
}

/** The whole window moved by `by`, held inside the extent at its width. */
export function slid(window: Window, by: number, extent: Window): Window {
  const [from, to] = extent;
  const width = window[1] - window[0];
  const lo = Math.max(window[0] + by, from);
  // Its end is the edge, not a start plus a width that rounds to just short of it.
  return lo + width >= to ? [Math.max(to - width, from), to] : [lo, lo + width];
}
