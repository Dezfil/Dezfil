"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { CameraHandle, CameraViewport } from "../../map/camera-handle";
import { fitCamera, paddingAround, project, type FitPadding } from "@/lib/fit-camera";
import type { Bounds } from "@/lib/geo-bounds";
import { coverCanvas } from "@/lib/world-cover";
import type { SmallShape } from "../small-screen";

/** A fit as it was made: the data, the page's size and what covered it. */
export interface LastFit {
  bounds: Bounds;
  size: { width: number; height: number };
  covered: FitPadding | null;
}

/** Closer than this the map counts as unmoved: a letter that loads late can
 * shift the card, and with it the middle, by a few pixels. */
const NEAR_PIXELS = 16;
const NEAR_ZOOM = 0.1;
/** Once around the world, in the pixels a coordinate is projected to. */
const WORLD = 512;

/** Whether the map still stands where its last fit put it. The map does not
 * carry out every fit as asked: data as wide as the world would take an
 * upright phone below its lowest zoom, and it stops there. */
export function stillAsFitted(last: LastFit | null, now: CameraViewport): boolean {
  if (!last?.covered) return false;
  const asked = fitCamera(last.bounds, last.size, paddingAround(last.covered, last.size), now);
  if (!asked) return false;
  const fitted = coverCanvas(asked, last.size.height);
  if (Math.abs(fitted.zoom - now.zoom) > NEAR_ZOOM) return false;
  const [x0, y0] = project(asked.lng, fitted.lat);
  const [x1, y1] = project(now.lng, now.lat);
  // The map names its middle between -180 and 180 degrees, a fit may not.
  const across = (x1 - x0) - WORLD * Math.round((x1 - x0) / WORLD);
  return Math.hypot(across, y1 - y0) * 2 ** now.zoom <= NEAR_PIXELS;
}

function fitAsMade(
  bounds: RefObject<Bounds | null>,
  page: RefObject<HTMLElement | null>,
  covered: RefObject<FitPadding | null>,
): LastFit | null {
  const root = page.current;
  if (!root || !bounds.current) return null;
  return { bounds: bounds.current, size: { width: root.clientWidth, height: root.clientHeight }, covered: covered.current };
}

/**
 * A phone turned with its map as it opened fits it anew: the old middle is
 * under the name or the card in the new shape. A map the reader has moved
 * stays where they put it. Answers with what notes a fit as it is made.
 */
export function useRefitOnTurn({
  shape,
  fitBounds,
  covered,
  page,
  camera,
  refit,
}: {
  shape: SmallShape | null;
  fitBounds: Bounds | null;
  covered: RefObject<FitPadding | null>;
  page: RefObject<HTMLElement | null>;
  camera: RefObject<CameraHandle | null>;
  refit: (bounds: Bounds) => void;
}): () => void {
  const last = useRef<LastFit | null>(null);
  const bounds = useRef(fitBounds);
  const note = useCallback(() => {
    last.current = fitAsMade(bounds, page, covered);
  }, [page, covered]);

  const was = useRef(shape);
  useEffect(() => {
    const turned = was.current !== null && shape !== null && was.current !== shape;
    was.current = shape;
    const now = turned ? camera.current?.currentViewport() : undefined;
    if (now && last.current && stillAsFitted(last.current, now)) refit([...last.current.bounds] as Bounds);
  }, [shape, camera, refit]);

  useEffect(() => {
    bounds.current = fitBounds;
    note();
  }, [fitBounds, note]);

  return note;
}
