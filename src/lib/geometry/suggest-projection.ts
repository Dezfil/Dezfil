import type { TableBox } from "@/lib/table-extents";
import type { ProjectionSuggestion } from "./types";

/**
 * Which projection a coordinate pair is in, when its numbers are not degrees
 * and nothing was said about them. Numbers alone never tell: every projection
 * in metres reads them all, a few hundred kilometres apart. So the rows are
 * read with each, and the one that puts them next to a table the person can
 * open is suggested, but only when it is the only one: a wrong guess looks
 * right on the page, and an empty field does not.
 */

/** How far from another table's box a row still counts as next to it. */
const NEAR_KM = 50;
/** A wider or taller box says nothing: almost anything lies in it. */
const WIDE_KM = 500;
/** How many of the rows have to lie there. The rest may be mistakes. */
const SHARE = 0.9;

const KM_PER_DEGREE_LAT = 110.57;
const KM_PER_DEGREE_LON = 111.32;

export type Pair = readonly [x: number, y: number];
/** Where a projection puts a row, or null where it puts it nowhere. */
export type Place = Pair | null;

export const NEXT_TO_YOUR_DATA = "These numbers are not degrees. This projection puts the rows next to your other data.";
export const CHOOSE_PROJECTION = "These numbers are not degrees. Choose the projection they are in.";
export const SWAPPED_DEGREES = "Read this way round, these numbers are not degrees. Swap the two columns, or choose the projection they are in.";

/** The rows that say something: two numbers, and not the 0/0 that stands for
 * "not known" in many files. */
export function tellingPairs(rows: readonly (readonly [unknown, unknown])[]): Pair[] {
  return rows.flatMap(([x, y]): Pair[] =>
    typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0) ? [[x, y]] : []);
}

const areDegrees = ([x, y]: Pair) => Math.abs(x) <= 180 && Math.abs(y) <= 90;

/** Whether most of these rows cannot be longitude and latitude. */
export function mostlyNotDegrees(pairs: readonly Pair[]): boolean {
  return pairs.filter((pair) => !areDegrees(pair)).length > pairs.length / 2;
}

/** Whether they would be, with the two columns the other way round. */
function degreesWhenSwapped(pairs: readonly Pair[]): boolean {
  return pairs.filter(([x, y]) => areDegrees([y, x])).length >= pairs.length * SHARE;
}

function isTooWide([west, south, east, north]: TableBox): boolean {
  const middle = ((south + north) / 2) * (Math.PI / 180);
  return (east - west) * KM_PER_DEGREE_LON * Math.cos(middle) > WIDE_KM || (north - south) * KM_PER_DEGREE_LAT > WIDE_KM;
}

/** Whether a place lies in a box or near it, the short way around the world. */
function isNear([lon, lat]: Pair, [west, south, east, north]: TableBox): boolean {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  const up = Math.max(south - lat, 0, lat - north) * KM_PER_DEGREE_LAT;
  const outside = lon >= west && lon <= east ? 0 : Math.min(Math.abs(lon - west), Math.abs(lon - east), 360 - Math.abs(lon - west), 360 - Math.abs(lon - east));
  return Math.hypot(up, outside * KM_PER_DEGREE_LON * Math.cos(lat * (Math.PI / 180))) <= NEAR_KM;
}

/** The suggestion for rows that are mostly not degrees. `readings` holds, for
 * each projection, where it puts each of the rows; `boxes` the ones around
 * the tables the person can open, without the table the rows are from. */
export function suggestProjection(pairs: readonly Pair[], readings: readonly { epsg: number; places: readonly Place[] }[], boxes: readonly TableBox[]): ProjectionSuggestion {
  if (degreesWhenSwapped(pairs)) return { epsg: null, reason: SWAPPED_DEGREES };
  const telling = boxes.filter((box) => !isTooWide(box));
  const fitting = readings.filter(({ places }) => telling.some((box) =>
    places.filter((place) => place !== null && isNear(place, box)).length >= pairs.length * SHARE));
  return fitting.length === 1 ? { epsg: fitting[0].epsg, reason: NEXT_TO_YOUR_DATA } : { epsg: null, reason: CHOOSE_PROJECTION };
}
