import { lonLatPairs } from "./od";

/** The pairs of columns whose names say that they hold a place: longitude and
 * latitude or x and y, and the words for metres on a grid. */
export function namedPairs(names: readonly string[]): { lon: string; lat: string }[] {
  const pairs = lonLatPairs(names).map(({ lon, lat }) => ({ lon, lat }));
  const byLower = new Map(names.map((name) => [name.toLowerCase(), name]));
  const lon = byLower.get("easting"), lat = byLower.get("northing");
  return lon !== undefined && lat !== undefined ? [...pairs, { lon, lat }] : pairs;
}

const LONGITUDE = /(?:^|[_\-\s])(?:longitude|längengrad|laengengrad)(?:$|[_\-\s])/i;
const LATITUDE = /(?:^|[_\-\s])(?:latitude|breitengrad)(?:$|[_\-\s])/i;
const ON_A_GRID = /(?:^|[_\-\s])[xy](?:$|[_\-\s])/i;

/** The columns whose names say that they hold degrees. The whole words say so
 * alone. The short ones can mean something else, as `long` does, and count
 * with their partner; x and y can be metres. */
export function namedDegrees(names: readonly string[]): Map<string, "longitude" | "latitude"> {
  const pairs = lonLatPairs(names.filter((name) => !ON_A_GRID.test(name)));
  return new Map([
    ...names.filter((name) => LONGITUDE.test(name) !== LATITUDE.test(name)).map((name) => [name, LONGITUDE.test(name) ? "longitude" : "latitude"] as const),
    ...pairs.flatMap(({ lon, lat }) => [[lon, "longitude"], [lat, "latitude"]] as const),
  ]);
}
