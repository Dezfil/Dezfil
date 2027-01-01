import type { Bounds } from "@/lib/geo-bounds";

/**
 * The frame a page opens its map in, told from every other one that is asked
 * for. All of them come to the canvas as the box of some data; only the first
 * view may be made anew by the page itself while the page still settles. A
 * frame that a person asked for, or that a new layer brought, is never touched.
 */
const openings = new WeakSet<Bounds>();

/** These bounds as the frame a page opens in. */
export function openingFrame(bounds: Bounds): Bounds {
  const frame: Bounds = [...bounds];
  openings.add(frame);
  return frame;
}

export const isOpeningFrame = (bounds: Bounds): boolean => openings.has(bounds);
