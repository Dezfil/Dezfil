"use client";

import { useEffect, useRef, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import type { Bounds } from "@/lib/geo-bounds";
import { FIT_MAX_ZOOM, FIT_PADDING, STRIP_AIR, STRIP_CLEAR, paddingAround, paddingBeside, type FitPadding } from "@/lib/fit-camera";
import { isOpeningFrame } from "./opening-frame";
import { partsOver } from "./parts-over";

/**
 * The canvas's camera requests, out of MapCanvas per the decomposition
 * rule. The fit contract is unchanged and shared with the published
 * viewer: a new `fitBounds` object animates a bounds fit,
 * timeline-aware, without flattening the camera. Point flights are the
 * builder-only addition: a new `flyTo` object flies to a point at its
 * requested zoom — a search result's close-zoom landing. A page that lays
 * its parts over the map says what they cover, and a fit keeps clear of it,
 * as it does on a phone of what stands in the map's corners (parts-over.ts).
 * The view padding sits here too: it is the third thing that moves the
 * camera on a host's word.
 *
 * MapLibre carries out one move at a time, and any other ends it where it
 * is. A padding that changes while a fit or a flight is on its way (a map
 * that opens before the page has read its panels' edges, a drawer that
 * closes as a layer lands) must not end it: the padding is taken at once
 * and the same request made again. A move that has ended, and one that a
 * hand on the map ended, is never made again.
 *
 * With one exception, the frame a page opens its map in on a phone
 * (opening-frame.ts). Its time strip waits for the dates of a layer and comes
 * after it: the frame is made once more then. Only within a few seconds, only
 * where it comes out another one, and not where the map has been moved, turned
 * or tilted meanwhile: what the page does later must not take a map away from
 * where a person left it.
 */

export interface FlyRequest {
  lng: number;
  lat: number;
  zoom: number;
}

export function useCameraRequests({
  mapRef,
  fitBounds,
  flyTo,
  timelineOpen,
  timelineDock,
  covered,
  fitMargin = FIT_PADDING,
  padding,
}: {
  mapRef: RefObject<maplibregl.Map | null>;
  fitBounds: Bounds | null | undefined;
  flyTo: FlyRequest | null | undefined;
  timelineOpen: boolean;
  /** The time strip, where it does not stand at the foot itself: over the
   * status pill, or a phone's card. */
  timelineDock?: RefObject<HTMLElement | null>;
  covered: RefObject<FitPadding | null> | undefined;
  /** The air a fit leaves around the data at each edge. */
  fitMargin?: number;
  padding: FitPadding | undefined;
}): void {
  // The request on its way, and how to make it again.
  const underWay = useRef<{ again: () => void } | null>(null);
  const carryOut = (map: maplibregl.Map, move: (mark: { request: object }) => void, done?: () => void) => {
    const request = { again: () => carryOut(map, move, done) };
    // The events of a move carry what was handed over with it, whether it
    // ran to its end or was ended. The move this one replaces ends first.
    const ended = (event: object) => {
      if (!("request" in event) || event.request !== request) return;
      map.off("moveend", ended);
      if (underWay.current === request) underWay.current = null;
      done?.();
    };
    underWay.current = request;
    map.on("moveend", ended);
    move({ request });
    // A fit with no room to go to starts no move, and so ends none.
    if (!map.isMoving()) ended({ request });
  };

  // Follow the visible window: the dock claiming or ceding the bottom
  // strip glides the view to keep the centered content centered — a pure
  // pan, no canvas resize. Deliberately NOT keyed to fullscreen: entering
  // fullscreen must not move a single map pixel.
  const paddingKey = padding ? JSON.stringify(padding) : null;
  const wanted = useRef<FitPadding | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !paddingKey) return;
    const next = JSON.parse(paddingKey) as FitPadding;
    wanted.current = next;
    if (samePadding(map.getPadding(), next)) return;
    const request = underWay.current;
    if (!request) {
      map.easeTo({ padding: next, duration: 300 });
      return;
    }
    takePadding(map, next);
    request.again();
    // The ref is a stable holder, not a reactive input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paddingKey]);

  const timelineOpenRef = useRef(timelineOpen);
  useEffect(() => {
    timelineOpenRef.current = timelineOpen;
  }, [timelineOpen]);
  // Fit-to-bounds when requested. With the timeline widget open, the frame
  // keeps clear of it — otherwise the data's southern edge (and the
  // playback action) hides behind it.
  const margins = (map: maplibregl.Map, bounds: Bounds, strip: boolean) => {
    const over = covered?.current;
    // A turned page asks before the map has read its new size.
    if (over) map.resize();
    return besideParts(map, bounds, over
      ? paddingAround(over, sizeOf(map))
      : strip
      ? { top: fitMargin, left: fitMargin, right: fitMargin, bottom: stripClear(map, timelineDock?.current, wanted.current) }
      : fitMargin);
  };
  const fit = (map: maplibregl.Map, bounds: Bounds, strip: () => boolean, frame?: OpeningFrame | null) => {
    settlePadding(map, wanted.current);
    carryOut(map, (mark) => {
      const padding = margins(map, bounds, strip());
      if (frame) Object.assign(frame, { margins: JSON.stringify(padding), rest: null });
      map.fitBounds(bounds, {
        padding,
        maxZoom: FIT_MAX_ZOOM,
        // Fit frames the data without flattening the camera: maplibre
        // resets bearing and pitch to 0 unless told otherwise.
        duration: 900,
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      }, mark);
    }, () => { if (frame && !underWay.current) frame.rest = { place: placeOf(map), at: performance.now() }; });
  };
  const opened = useRef<OpeningFrame | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (fitBounds && map) {
      const mayChange = isOpeningFrame(fitBounds) && !timelineOpenRef.current && partsOver(map.getContainer()).length > 0;
      opened.current = mayChange ? { bounds: fitBounds, margins: "", rest: null } : null;
      fit(map, fitBounds, () => timelineOpenRef.current, opened.current);
    }
    // The refs are stable holders, not reactive inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitBounds]);
  useEffect(() => {
    const map = mapRef.current, frame = opened.current;
    if (!timelineOpen || !map || !frame) return;
    return whenArranged(map, () => map.isMoving() && !underWay.current, () => {
      if (opened.current !== frame) return;
      opened.current = null;
      const { rest } = frame;
      if (rest && (rest.place !== placeOf(map) || performance.now() - rest.at > SETTLING)) return;
      // The strip is one of the parts over the map, and takes no more.
      if (JSON.stringify(margins(map, frame.bounds, false)) !== frame.margins) fit(map, frame.bounds, () => false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (flyTo && map) {
      opened.current = null;
      settlePadding(map, wanted.current);
      carryOut(map, (mark) => {
        map.flyTo({
          center: [flyTo.lng, flyTo.lat],
          zoom: flyTo.zoom,
          duration: 900,
          bearing: map.getBearing(),
          pitch: map.getPitch(),
        }, mark);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyTo]);
}

/** A fit's margins, and more of them where a phone's buttons would lie over the
 * data. They come on top of the view's own padding. */
function besideParts(map: maplibregl.Map, bounds: Bounds, margin: FitPadding | number): FitPadding | number {
  const parts = partsOver(map.getContainer());
  if (parts.length === 0) return margin;
  const own = map.getPadding(), air = typeof margin === "number" ? { top: margin, right: margin, bottom: margin, left: margin } : margin;
  const both = (sign: 1 | -1, edges: FitPadding): FitPadding => ({
    top: edges.top + sign * (own.top ?? 0), right: edges.right + sign * (own.right ?? 0), bottom: edges.bottom + sign * (own.bottom ?? 0), left: edges.left + sign * (own.left ?? 0),
  });
  const plain = both(1, air), beside = paddingBeside(parts, bounds, sizeOf(map), plain, { bearing: map.getBearing(), pitch: map.getPitch() });
  return beside === plain ? margin : both(-1, beside);
}

/** The frame a phone opened its map in, while its time strip may still come:
 * the margins it was made with, and where and when it left the map at rest,
 * null on the way. Gone once anything else is asked for. */
interface OpeningFrame {
  bounds: Bounds;
  margins: string;
  rest: { place: string; at: number } | null;
}

/** How long after it came to rest such a frame may be made once more. */
const SETTLING = 5_000;

/** Where a map stands, but for what a camera's sums leave behind the point. */
const placeOf = (map: maplibregl.Map): string => {
  const { lng, lat } = map.getCenter();
  return [lng, lat, map.getZoom(), map.getBearing(), map.getPitch()].map((one) => one.toFixed(6)).join();
};

/** Calls back once the parts over the map have found their places beside a
 * strip that has just come: they stand where they stood a moment before, and
 * the map does not glide. Not at all where that goes on. */
const MOMENT = 120;
const MOMENTS = 25;
function whenArranged(map: maplibregl.Map, glides: () => boolean, then: () => void): () => void {
  let before = "", looks = 0, timer = setTimeout(function look() {
    const now = glides() ? "" : JSON.stringify(partsOver(map.getContainer()));
    if (now && now === before) return then();
    before = now;
    if (++looks < MOMENTS) timer = setTimeout(look, MOMENT);
  }, MOMENT);
  return () => clearTimeout(timer);
}

/** What a fit leaves at the foot for the time strip: up to its top edge, less
 * what the view's own padding takes there already, and a little air. */
function stripClear(map: maplibregl.Map, strip: HTMLElement | null | undefined, padding: FitPadding | null): number {
  if (!strip) return STRIP_CLEAR;
  const foot = map.getContainer().getBoundingClientRect().bottom - (padding?.bottom ?? 0);
  return Math.max(0, foot - strip.getBoundingClientRect().top) + STRIP_AIR;
}

/** Takes a padding at once and leaves the picture where it is: the ground
 * under the new open part's middle becomes the center. Ends any move. */
function takePadding(map: maplibregl.Map, next: FitPadding): void {
  const { width, height } = sizeOf(map);
  const middle: [number, number] = [(next.left + width - next.right) / 2, (next.top + height - next.bottom) / 2];
  map.jumpTo({ center: map.unproject(middle), padding: next });
}

/** A request would end a glide half way and keep the padding it had got to. */
function settlePadding(map: maplibregl.Map, wanted: FitPadding | null): void {
  if (wanted && !samePadding(map.getPadding(), wanted)) takePadding(map, wanted);
}

function samePadding(now: maplibregl.PaddingOptions, next: FitPadding): boolean {
  return now.top === next.top && now.right === next.right && now.bottom === next.bottom && now.left === next.left;
}

function sizeOf(map: maplibregl.Map): { width: number; height: number } {
  const { clientWidth, clientHeight } = map.getContainer();
  return { width: clientWidth, height: clientHeight };
}
