import { MAP_MAX_ZOOM, MAP_MIN_ZOOM } from "./map-runtime-limits";

/** The world at zoom 0, in CSS pixels. */
const WORLD = 512;

/** Web-Mercator y normalized to [0, 1] — 0 at the world's north edge
 * (85.051°), 1 at its south. Matches MapLibre's internal projection. */
const mercatorY = (lat: number) =>
  (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
const latFromMercatorY = (y: number) =>
  (360 / Math.PI) * Math.atan(Math.exp(((180 - y * 360) * Math.PI) / 180)) - 90;

/** The lowest zoom at which the world is as tall as a canvas this high. */
export const floorFor = (height: number) => Math.max(MAP_MIN_ZOOM, Math.log2(height / WORLD));

/**
 * What a canvas this high makes of a camera it is asked for: the world always
 * covers it from top to bottom, so it goes no lower than its floor and its
 * middle comes no nearer to a pole than half its height. `offset` is how far
 * uneven padding sets that middle off, in pixels.
 */
export function coverCanvas(
  asked: { lat: number; zoom: number },
  height: number,
  { floor = floorFor(height), offset = 0 }: { floor?: number; offset?: number } = {},
): { lat: number; zoom: number } {
  const zoom = Math.min(Math.max(asked.zoom, floor), MAP_MAX_ZOOM);
  const worldSize = WORLD * Math.pow(2, zoom);
  const lo = height / 2 + offset;
  const hi = worldSize - height / 2 + offset;
  const y = mercatorY(asked.lat) * worldSize;
  const clamped = lo <= hi ? Math.min(Math.max(y, lo), hi) : (lo + hi) / 2;
  return { lat: latFromMercatorY(clamped / worldSize), zoom };
}
