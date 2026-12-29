import type { Box } from "./tile-geometry";

/** Between a tile and its hint, on the screen. */
const GAP = 6;
/** The widest a hint gets, about forty letters. */
const WIDEST = 264;

const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const inside = (a: Box, b: Box) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
/** From `at`, as far as it takes to keep `length` between the two ends. */
const kept = (at: number, length: number, from: number, to: number) => Math.max(from, Math.min(at, to - length));

/** How wide a hint may get: all of the free canvas where it would be too tall
 * for it otherwise, as over high results. `heightAt` measures it at a width. */
export function hintWidth(free: Box, heightAt: (width: number) => number): number {
  const all = free.right - free.left;
  const width = Math.min(WIDEST, all);
  return heightAt(width) <= free.bottom - free.top ? width : all;
}

/**
 * Where a tile's hint stands, on the screen: under the tile and centred on it,
 * over it, or beside it, the first of these that is in the free canvas and
 * lies on nothing else there. Where none is, it stays under the tile, and in
 * the free canvas in any case.
 */
export function hintPlace(tile: Box, size: { width: number; height: number }, free: Box, others: readonly Box[]): { left: number; top: number } {
  const across = kept((tile.left + tile.right - size.width) / 2, size.width, free.left, free.right);
  const along = kept((tile.top + tile.bottom - size.height) / 2, size.height, free.top, free.bottom);
  const at = (left: number, top: number): Box => ({ left, top, right: left + size.width, bottom: top + size.height });
  const [under, over] = [at(across, tile.bottom + GAP), at(across, tile.top - GAP - size.height)];
  const beside = [at(tile.right + GAP, along), at(tile.left - GAP - size.width, along)];
  const places = [under, over, ...beside].filter((b) => inside(b, free));
  const place = places.find((b) => !others.some((o) => meets(b, o))) ?? places.find((b) => b === under || b === over);
  return { left: place?.left ?? across, top: place?.top ?? kept(under.top, size.height, free.top, free.bottom) };
}
