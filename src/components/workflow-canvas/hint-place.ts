import type { Box } from "./tile-geometry";

/** Between a tile and its hint, on the screen. */
const GAP = 6;

const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Where a tile's hint stands, on the screen: under the tile and centred on it,
 * or over it where it would leave the free canvas or lie on another tile, and
 * never past the free canvas's sides. Where neither is clear it stays under
 * the tile, and in the free canvas in any case.
 */
export function hintPlace(tile: Box, size: { width: number; height: number }, free: Box, others: readonly Box[]): { left: number; top: number } {
  const middle = (tile.left + tile.right) / 2;
  const left = Math.max(free.left, Math.min(middle - size.width / 2, free.right - size.width));
  const at = (top: number): Box => ({ left, top, right: left + size.width, bottom: top + size.height });
  const places = [at(tile.bottom + GAP), at(tile.top - GAP - size.height)].filter((b) => b.top >= free.top && b.bottom <= free.bottom);
  const place = places.find((b) => !others.some((o) => meets(b, o))) ?? places[0];
  return { left, top: place?.top ?? Math.max(free.top, Math.min(tile.bottom + GAP, free.bottom - size.height)) };
}
