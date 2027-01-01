import type { Bounds } from "./geo-bounds";
import { coverCanvas } from "./world-cover";

/** Fit's margin around the data, in CSS pixels, and the closest it goes.
 * One value for the builder's Fit and for anything that frames like it. */
export const FIT_PADDING = 64;
export const FIT_MAX_ZOOM = 15;

/** The air a fit leaves over the time strip, and all it leaves at the foot
 * where the strip stands 16 pixels above it, 112 high. */
export const STRIP_AIR = 22;
export const STRIP_CLEAR = 16 + 112 + STRIP_AIR;

export interface FitPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface FitCamera {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

/** The margin on a small page, where Fit's own would take a third of the width. */
const SMALL_MARGIN = 24;
/** What a fit keeps for the data on a page that covers nearly all of its map. */
const LEAST_ROOM = 48;

/**
 * A fit's margins on a page whose parts lie over the map's edges: what they
 * cover, and a little air. Where that would leave the data next to nothing
 * both margins give way together, since a fit with no room moves nowhere.
 */
export function paddingAround(covered: FitPadding, size: { width: number; height: number }): FitPadding {
  const along = (before: number, after: number, length: number) => {
    const wished = [before + SMALL_MARGIN, after + SMALL_MARGIN];
    const share = Math.min(1, Math.max(0, length - LEAST_ROOM) / (wished[0] + wished[1]));
    return wished.map((margin) => margin * share);
  };
  const [top, bottom] = along(covered.top, covered.bottom, size.height);
  const [left, right] = along(covered.left, covered.right, size.width);
  return { top, right, bottom, left };
}

/** A part over the map that takes a piece of its edges and not all of one, a
 * column of buttons or the map's credit, in the canvas's pixels. */
export interface PartBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** As near as such a part may come to the box of the data: a dot is drawn
 * round its place. And the air a fit leaves beside one it has to avoid. */
const CLEAR = 8;
const PART_AIR = 16;

/** How many zoom levels a fit gives up at most for a clear view of the data:
 * at half of its size the reader has lost more than the parts hide. */
const MOST_GIVEN_UP = 1;

/**
 * A fit's margins with the data clear of the parts in the map's corners. Each
 * part that is in the way can be passed beside it or under it: of the frames
 * that show the data at half of its plain size or larger, the one in which the
 * parts hide least of its box, and of those the one that shows it largest.
 * That is the plain fit wherever it hides nothing, and it stays the plain one
 * where no frame hides less: for data as wide as the world, which the map
 * shows no smaller, and on a page with no room left.
 */
export function paddingBeside(
  parts: readonly PartBox[],
  bounds: Bounds,
  size: { width: number; height: number },
  padding: FitPadding,
  view: { bearing: number; pitch: number },
): FitPadding {
  const look = (frame: FitPadding) => {
    const box = drawnBox(bounds, size, frame, view);
    return box && { frame, zoom: box.zoom, hidden: hiddenShare(box, parts), taken: frame.left + frame.right + frame.top + frame.bottom };
  };
  const plain = look(padding);
  if (!plain || plain.hidden === 0) return padding;
  let best = plain;
  for (const frame of parts.reduce<FitPadding[]>((open, part) => open.flatMap((one) => [one, ...past(part, one, size)]), [padding])) {
    if (Math.min(size.width - frame.left - frame.right, size.height - frame.top - frame.bottom) < LEAST_ROOM) continue;
    const next = look(frame);
    if (!next || plain.zoom - next.zoom > MOST_GIVEN_UP) continue;
    if (next.hidden < best.hidden || (next.hidden === best.hidden && (next.zoom > best.zoom || (next.zoom === best.zoom && next.taken < best.taken)))) best = next;
  }
  return best.frame;
}

/** Where a fit with these margins draws the box of the data, on a map that
 * the world has to cover: near its lowest zoom it is drawn larger than asked
 * for, and not in the middle. */
function drawnBox(bounds: Bounds, size: { width: number; height: number }, padding: FitPadding, view: { bearing: number; pitch: number }): (PartBox & { zoom: number }) | null {
  const asked = fitCamera(bounds, size, padding, view);
  if (!asked) return null;
  const { lat, zoom } = coverCanvas(asked, size.height), scale = 2 ** zoom;
  const { nw, se, spanX, spanY } = spanOf(bounds, view.bearing), [x, y] = project(asked.lng, lat);
  const [dx, dy] = rotate([(nw[0] + se[0]) / 2 - x, (nw[1] + se[1]) / 2 - y], (-view.bearing * Math.PI) / 180);
  const middle = [size.width / 2 + dx * scale, size.height / 2 + dy * scale], half = [(spanX * scale) / 2, (spanY * scale) / 2];
  return { left: middle[0] - half[0], right: middle[0] + half[0], top: middle[1] - half[1], bottom: middle[1] + half[1], zoom };
}

/** How much of this box the parts hide, in thousandths, with the air that a
 * dot at its edge takes. */
function hiddenShare(box: PartBox, parts: readonly PartBox[]): number {
  const left = box.left - CLEAR, right = box.right + CLEAR, top = box.top - CLEAR, bottom = box.bottom + CLEAR;
  const hidden = parts.reduce((sum, part) =>
    sum + Math.max(0, Math.min(right, part.right) - Math.max(left, part.left)) * Math.max(0, Math.min(bottom, part.bottom) - Math.max(top, part.top)), 0);
  return Math.ceil((1000 * hidden) / ((right - left) * (bottom - top)) - 1e-6);
}

/** The frame beside a part, and the one over or under it, whichever side of
 * the map the part is nearer to. */
function past(part: PartBox, frame: FitPadding, size: { width: number; height: number }): FitPadding[] {
  const far = { right: size.width - part.left, bottom: size.height - part.top };
  const across = part.left < size.width - part.right
    ? { left: Math.max(frame.left, part.right + PART_AIR) } : { right: Math.max(frame.right, far.right + PART_AIR) };
  const along = part.top < size.height - part.bottom
    ? { top: Math.max(frame.top, part.bottom + PART_AIR) } : { bottom: Math.max(frame.bottom, far.bottom + PART_AIR) };
  return [{ ...frame, ...across }, { ...frame, ...along }];
}

/** The world's width and height at zoom 0, and how far north and south a
 * map in Web Mercator goes. */
export const TILE_SIZE = 512;
export const MAX_LATITUDE = 85.051129;

/** A coordinate in Web Mercator pixels at zoom 0 (a 512 pixel world). */
export function project(lng: number, lat: number): [number, number] {
  const y = Math.min(Math.max(lat, -MAX_LATITUDE), MAX_LATITUDE);
  return [
    ((180 + lng) / 360) * TILE_SIZE,
    ((180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (y * Math.PI) / 360))) / 360) * TILE_SIZE,
  ];
}

export function unproject(x: number, y: number): [number, number] {
  return [
    (x / TILE_SIZE) * 360 - 180,
    (360 / Math.PI) * Math.atan(Math.exp(((180 - (y / TILE_SIZE) * 360) * Math.PI) / 180)) - 90,
  ];
}

export function rotate([x, y]: [number, number], radians: number): [number, number] {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [cos * x - sin * y, sin * x + cos * y];
}

/**
 * The camera MapLibre's fitBounds lands on for these bounds in a canvas of
 * this size, computed without a map: the same Web Mercator arithmetic
 * (the box rotated by the bearing, the zoom that fits it inside the
 * padding, no closer than the limit, the center shifted by uneven
 * padding), so a host that must know the camera before its map exists
 * frames exactly as Fit does. Like fitBounds, the pitch is applied after
 * the fit and does not enter it. Null when the padding leaves no room.
 */
export function fitCamera(
  bounds: Bounds,
  size: { width: number; height: number },
  padding: FitPadding,
  view: { bearing: number; pitch: number },
  maxZoom: number = FIT_MAX_ZOOM,
): FitCamera | null {
  const { nw, se, spanX, spanY } = spanOf(bounds, view.bearing);
  const availableWidth = size.width - padding.left - padding.right;
  const availableHeight = size.height - padding.top - padding.bottom;
  if (availableWidth < 0 || availableHeight < 0) return null;
  const zoom = Math.min(Math.log2(Math.min(availableWidth / spanX, availableHeight / spanY)), maxZoom);
  return inOpenPart([(nw[0] + se[0]) / 2, (nw[1] + se[1]) / 2], zoom, padding, view);
}

/** The box of these bounds as a map turned this way draws it, at zoom 0, and
 * two of its corners. */
function spanOf([[w, s], [e, n]]: Bounds, bearing: number) {
  const nw = project(w, n);
  const se = project(e, s);
  const radians = (-bearing * Math.PI) / 180;
  const corners = [nw, project(e, n), se, project(w, s)].map((p) => rotate(p, radians));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  return { nw, se, spanX: Math.max(...xs) - Math.min(...xs), spanY: Math.max(...ys) - Math.min(...ys) };
}

/** The camera that shows a point of the zoom 0 world in the middle of what
 * the padding leaves open, rather than in the canvas's own. */
function inOpenPart([x, y]: [number, number], zoom: number, padding: FitPadding, view: { bearing: number; pitch: number }): FitCamera {
  const [offsetX, offsetY] = rotate(
    [(padding.left - padding.right) / 2, (padding.top - padding.bottom) / 2],
    (view.bearing * Math.PI) / 180,
  );
  const scale = 1 / 2 ** zoom;
  const [lng, lat] = unproject(x - offsetX * scale, y - offsetY * scale);
  return { lng, lat, zoom, pitch: view.pitch, bearing: view.bearing };
}

/** The page an author is taken to have framed a map for, in CSS pixels. A
 * saved view names a middle and a zoom, not the size it was seen in. */
export const AUTHOR_FRAME = { width: 1280, height: 720 } as const;

/**
 * The camera that shows, clear of this canvas's padding, the ground that a
 * saved view covers in the author's frame. It works on the frame as it was
 * seen, so a turned map keeps what it showed and no more. As in a fit, the
 * pitch is applied after and does not enter it. Null when the padding leaves
 * no room.
 */
export function fitView(
  saved: { lng: number; lat: number; zoom: number },
  size: { width: number; height: number },
  padding: FitPadding,
  view: { bearing: number; pitch: number },
): FitCamera | null {
  const width = size.width - padding.left - padding.right;
  const height = size.height - padding.top - padding.bottom;
  if (width <= 0 || height <= 0) return null;
  const share = Math.min(width / AUTHOR_FRAME.width, height / AUTHOR_FRAME.height);
  return inOpenPart(project(saved.lng, saved.lat), saved.zoom + Math.log2(share), padding, view);
}
