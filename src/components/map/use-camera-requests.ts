"use client";

import { useEffect, useRef, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import type { Bounds } from "@/lib/geo-bounds";
import { FIT_MAX_ZOOM, FIT_PADDING, STRIP_AIR, STRIP_CLEAR, paddingAround, type FitPadding } from "@/lib/fit-camera";

/**
 * The canvas's camera requests, out of MapCanvas per the decomposition
 * rule. The fit contract is unchanged and shared with the published
 * viewer: a new `fitBounds` object animates a bounds fit,
 * timeline-aware, without flattening the camera. Point flights are the
 * builder-only addition: a new `flyTo` object flies to a point at its
 * requested zoom — a search result's close-zoom landing. A page that lays
 * its parts over the map says what they cover, and a fit keeps clear of it.
 * The view padding sits here too: it is the third thing that moves the
 * camera on a host's word.
 *
 * MapLibre carries out one move at a time, and any other ends it where it
 * is. A padding that changes while a fit or a flight is on its way (a map
 * that opens before the page has read its panels' edges, a drawer that
 * closes as a layer lands) must not end it: the padding is taken at once
 * and the same request made again. A move that has ended, and one that a
 * hand on the map ended, is never made again.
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
  const carryOut = (map: maplibregl.Map, move: (mark: { request: object }) => void) => {
    const request = { again: () => carryOut(map, move) };
    // The events of a move carry what was handed over with it, whether it
    // ran to its end or was ended. The move this one replaces ends first.
    const ended = (event: object) => {
      if (!("request" in event) || event.request !== request) return;
      map.off("moveend", ended);
      if (underWay.current === request) underWay.current = null;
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
  useEffect(() => {
    const map = mapRef.current;
    if (fitBounds && map) {
      settlePadding(map, wanted.current);
      carryOut(map, (mark) => {
        const over = covered?.current;
        // A turned page asks before the map has read its new size.
        if (over) map.resize();
        map.fitBounds(fitBounds, {
          padding: over
            ? paddingAround(over, sizeOf(map))
            : timelineOpenRef.current
            ? { top: fitMargin, left: fitMargin, right: fitMargin, bottom: stripClear(map, timelineDock?.current, wanted.current) }
            : fitMargin,
          maxZoom: FIT_MAX_ZOOM,
          // Fit frames the data without flattening the camera: maplibre
          // resets bearing and pitch to 0 unless told otherwise.
          duration: 900,
          bearing: map.getBearing(),
          pitch: map.getPitch(),
        }, mark);
      });
    }
    // The refs are stable holders, not reactive inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitBounds]);

  useEffect(() => {
    const map = mapRef.current;
    if (flyTo && map) {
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
