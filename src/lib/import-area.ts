import { bboxAreaKm2, type Bbox } from "./bbox";

/**
 * Where an area to import starts: around the person's own data rather than
 * around the world. Pure, for the server, which picks the box, and for the
 * page, which fits it to what one import may cover.
 */

export interface PlacedTable {
  box: Bbox;
  /** When its data last changed, as an ISO time. */
  changed: string;
}

/** A box around more than half the world says nothing of a place: it is a
 * table of the whole world, or one across the date line, whose numbers run
 * the other way around, so that its middle has no row in it. */
const HALF_WORLD = 180;

const overlap = (a: Bbox, b: Bbox) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** The table changed last, joined with those that overlap it. Not all of
 * them: the box around Berlin and New York is the Atlantic. */
export function startBox(tables: readonly PlacedTable[]): Bbox | null {
  const places = tables.filter(({ box }) => box[2] - box[0] <= HALF_WORLD);
  if (places.length === 0) return null;
  const last = places.reduce((latest, one) => (one.changed > latest.changed ? one : latest));
  return places.filter(({ box }) => overlap(box, last.box)).reduce<Bbox>(
    (joined, { box }) => [Math.min(joined[0], box[0]), Math.min(joined[1], box[1]), Math.max(joined[2], box[2]), Math.max(joined[3], box[3])],
    last.box,
  );
}

/** How far the maps go to the north and the south. */
const MAP_EDGE = 85;
/** Room around the data on each side: a share of its size, and at least a
 * kilometre, which gives a table of one point an area too. */
const MARGIN = 0.05;
const LEAST_KM = 1;

function withMargin([west, south, east, north]: Bbox): Bbox | null {
  const middle = Math.min(Math.abs(south + north) / 2, MAP_EDGE) * (Math.PI / 180);
  const across = Math.max((east - west) * MARGIN, LEAST_KM / (111.32 * Math.cos(middle)));
  const along = Math.max((north - south) * MARGIN, LEAST_KM / 110.57);
  const box: Bbox = [
    Math.max(west - across, -180), Math.max(south - along, -MAP_EDGE),
    Math.min(east + across, 180), Math.min(north + along, MAP_EDGE),
  ];
  return box[0] < box[2] && box[1] < box[3] ? box : null;
}

/** Just inside the limit, so that a map's rounding does not put the first
 * area over it. */
const INSIDE = 0.99;

/** The same box, or its middle as far as the limit reaches. */
export function cutToLimit(box: Bbox, limitKm2: number | null): Bbox {
  const area = bboxAreaKm2(box);
  if (limitKm2 === null || area <= limitKm2) return box;
  const share = Math.sqrt((limitKm2 * INSIDE) / area);
  const [west, south, east, north] = box;
  const [x, y] = [(west + east) / 2, (south + north) / 2];
  const [w, h] = [((east - west) / 2) * share, ((north - south) / 2) * share];
  return [x - w, y - h, x + w, y + h];
}

/** The area an import starts with, around the box of the data. */
export function startArea(box: Bbox, limitKm2: number | null): Bbox | null {
  const area = withMargin(box);
  return area && cutToLimit(area, limitKm2);
}
