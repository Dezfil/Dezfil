"use client";

import { useEffect, useRef, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import type { Bounds } from "@/lib/geo-bounds";
import { FIT_MAX_ZOOM, FIT_PADDING, paddingAround, type FitPadding } from "@/lib/fit-camera";

/**
 * The canvas's camera requests, out of MapCanvas per the decomposition
 * rule. The fit contract is unchanged and shared with the published
 * viewer: a new `fitBounds` object animates a bounds fit,
 * timeline-aware, without flattening the camera. Point flights are the
 * builder-only addition: a new `flyTo` object flies to a point at its
 * requested zoom — a search result's close-zoom landing. A page that lays
 * its parts over the map says what they cover, and a fit keeps clear of it.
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
  covered,
  fitMargin = FIT_PADDING,
}: {
  mapRef: RefObject<maplibregl.Map | null>;
  fitBounds: Bounds | null | undefined;
  flyTo: FlyRequest | null | undefined;
  timelineOpen: boolean;
  covered: RefObject<FitPadding | null> | undefined;
  /** The air a fit leaves around the data at each edge. */
  fitMargin?: number;
}): void {
  const timelineOpenRef = useRef(timelineOpen);
  useEffect(() => {
    timelineOpenRef.current = timelineOpen;
  }, [timelineOpen]);
  // Fit-to-bounds when requested. With the timeline widget open, the frame
  // keeps clear of it — otherwise the data's southern edge (and the
  // playback action) hides behind it.
  useEffect(() => {
    if (fitBounds && mapRef.current) {
      const over = covered?.current;
      // A turned page asks before the map has read its new size.
      if (over) mapRef.current.resize();
      mapRef.current.fitBounds(fitBounds, {
        padding: over
          ? paddingAround(over, sizeOf(mapRef.current))
          : timelineOpenRef.current
          ? { top: fitMargin, left: fitMargin, right: fitMargin, bottom: 150 }
          : fitMargin,
        maxZoom: FIT_MAX_ZOOM,
        // Fit frames the data without flattening the camera: maplibre
        // resets bearing and pitch to 0 unless told otherwise.
        duration: 900,
        bearing: mapRef.current.getBearing(),
        pitch: mapRef.current.getPitch(),
      });
    }
    // The refs are stable holders, not reactive inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitBounds]);

  useEffect(() => {
    if (flyTo && mapRef.current) {
      mapRef.current.flyTo({
        center: [flyTo.lng, flyTo.lat],
        zoom: flyTo.zoom,
        duration: 900,
        bearing: mapRef.current.getBearing(),
        pitch: mapRef.current.getPitch(),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyTo]);
}

function sizeOf(map: maplibregl.Map): { width: number; height: number } {
  const { clientWidth, clientHeight } = map.getContainer();
  return { width: clientWidth, height: clientHeight };
}
