import { lonLatPairs } from "./od";

/** The pairs of columns whose names say that they hold a place: longitude and
 * latitude or x and y, and the words for metres on a grid. */
export function namedPairs(names: readonly string[]): { lon: string; lat: string }[] {
  const pairs = lonLatPairs(names).map(({ lon, lat }) => ({ lon, lat }));
  const byLower = new Map(names.map((name) => [name.toLowerCase(), name]));
  const lon = byLower.get("easting"), lat = byLower.get("northing");
  return lon !== undefined && lat !== undefined ? [...pairs, { lon, lat }] : pairs;
}
