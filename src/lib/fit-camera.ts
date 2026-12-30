import type { Bounds } from "./geo-bounds";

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
  const [[w, s], [e, n]] = bounds;
  const nw = project(w, n);
  const se = project(e, s);
  const radians = (-view.bearing * Math.PI) / 180;
  const corners = [nw, project(e, n), se, project(w, s)].map((p) => rotate(p, radians));
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const availableWidth = size.width - padding.left - padding.right;
  const availableHeight = size.height - padding.top - padding.bottom;
  if (availableWidth < 0 || availableHeight < 0) return null;
  const zoom = Math.min(Math.log2(Math.min(availableWidth / spanX, availableHeight / spanY)), maxZoom);
  return inOpenPart([(nw[0] + se[0]) / 2, (nw[1] + se[1]) / 2], zoom, padding, view);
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
