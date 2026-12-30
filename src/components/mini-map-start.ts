import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { bboxAreaKm2, type Bbox } from "@/lib/bbox";
import { cutToLimit, startArea } from "@/lib/import-area";

/** The rectangle as shares of the map's place, so that it stands still while
 * the map moves under it. */
export interface RectFractions {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * How the rectangle comes to its first place.
 *
 * - `view`: the map opened on a view of its own, and the rectangle in it.
 * - `data`: around the box of the person's data.
 * - `zoom`: nothing to start from; there is no rectangle until the map
 *   shows little enough for one.
 */
export type RectStart = { kind: "view" } | { kind: "data"; box: Bbox } | { kind: "zoom" };

export const DEFAULT_RECT: RectFractions = { x0: 0.18, y0: 0.16, x1: 0.82, y1: 0.84 };
export const MIN_SIZE = 0.08;

/** What the rectangle covers, kept inside the world. */
export function rectBox(map: maplibregl.Map, container: Element, rect: RectFractions): Bbox {
  const { width, height } = container.getBoundingClientRect();
  const nw = map.unproject([rect.x0 * width, rect.y0 * height]);
  const se = map.unproject([rect.x1 * width, rect.y1 * height]);
  return [
    Math.max(-180, Math.min(nw.lng, se.lng)),
    Math.max(-90, Math.min(nw.lat, se.lat)),
    Math.min(180, Math.max(nw.lng, se.lng)),
    Math.min(90, Math.max(nw.lat, se.lat)),
  ];
}

function rectAround(map: maplibregl.Map, container: Element, [west, south, east, north]: Bbox): RectFractions {
  const { width, height } = container.getBoundingClientRect();
  const nw = map.project([west, north]), se = map.project([east, south]);
  return { x0: nw.x / width, y0: nw.y / height, x1: se.x / width, y1: se.y / height };
}

/** Move the map, at once, so that the box stands where the rectangle does. */
function frame(map: maplibregl.Map, container: Element, box: Bbox): RectFractions {
  const { width, height } = container.getBoundingClientRect();
  map.fitBounds([[box[0], box[1]], [box[2], box[3]]], {
    padding: {
      left: DEFAULT_RECT.x0 * width, right: (1 - DEFAULT_RECT.x1) * width,
      top: DEFAULT_RECT.y0 * height, bottom: (1 - DEFAULT_RECT.y1) * height,
    },
    animate: false,
  });
  return rectAround(map, container, box);
}

/** Less than this of the map's place, and its corners stand too close to be
 * dragged further in. */
const ROOM = 2 * MIN_SIZE;

/** The rectangle in the map's own view, cut to the limit. Where that would
 * leave too little of it to take hold of, the map comes closer instead, or
 * there is none yet when the map is to stay. */
function inView(map: maplibregl.Map, container: Element, limitKm2: number | null, stays: boolean): RectFractions | null {
  const box = rectBox(map, container, DEFAULT_RECT);
  const cut = cutToLimit(box, limitKm2);
  if (cut === box) return DEFAULT_RECT;
  const rect = rectAround(map, container, cut);
  if (rect.x1 - rect.x0 >= ROOM && rect.y1 - rect.y0 >= ROOM) return rect;
  return stays ? null : frame(map, container, cut);
}

/**
 * The rectangle of the import dialog's map, from where it starts. It is
 * placed once. After that it is the person's: a theme with a smaller limit
 * leaves it, and looking at a boundary moves the map only until they are back.
 */
export function useRectStart({ map: mapRef, container: containerRef, ready, mode, start, limitKm2 }: {
  map: RefObject<maplibregl.Map | null>;
  container: RefObject<HTMLElement | null>;
  /** The map has loaded. */
  ready: boolean;
  /** How an area is chosen now; `idle` for a boundary. */
  mode: string;
  /** Null until it is known. */
  start: RectStart | null;
  limitKm2: number | null;
}) {
  const [rect, setRect] = useState<RectFractions | null>(null);
  const [placed, setPlaced] = useState(false);
  /** The person moved the map or chose on it before the start was known: the
   * map stays where they have it. */
  const touched = useRef(false);

  useEffect(() => {
    const map = mapRef.current, container = containerRef.current;
    if (!map || !container || !ready || !start || placed || mode === "idle") return;
    const area = start.kind === "data" && !touched.current ? startArea(start.box, limitKm2) : null;
    if (start.kind === "view") setRect(inView(map, container, limitKm2, touched.current));
    else if (area) setRect(frame(map, container, area));
    setPlaced(true);
  }, [mapRef, containerRef, ready, mode, start, limitKm2, placed]);

  // Without a start the rectangle comes as soon as the view is small enough.
  const zoomFirst = placed && rect === null;
  useEffect(() => {
    const map = mapRef.current, container = containerRef.current;
    if (!map || !container || !zoomFirst || mode !== "rect") return;
    const look = () => {
      if (limitKm2 === null || bboxAreaKm2(rectBox(map, container, DEFAULT_RECT)) <= limitKm2) setRect(DEFAULT_RECT);
    };
    look();
    map.on("moveend", look);
    return () => { map.off("moveend", look); };
  }, [mapRef, containerRef, zoomFirst, mode, limitKm2]);

  /** Where the map was before it went to a boundary. */
  const left = useRef<{ center: maplibregl.LngLat; zoom: number } | null>(null);
  const leave = useCallback(() => {
    const map = mapRef.current;
    if (map && !left.current) left.current = { center: map.getCenter(), zoom: map.getZoom() };
  }, [mapRef]);
  useEffect(() => {
    if (mode === "idle" || !left.current) return;
    if (rect) mapRef.current?.jumpTo(left.current);
    left.current = null;
  }, [mapRef, mode, rect]);

  const touch = useCallback(() => { touched.current = true; }, []);
  return { rect, setRect, zoomFirst, touch, leave };
}
