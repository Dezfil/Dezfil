"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { CameraHandle, CameraViewport } from "../../map/camera-handle";
import { fitCamera, fitView, paddingAround, paddingBeside, project, type FitCamera, type FitPadding, type PartBox } from "@/lib/fit-camera";
import { partsOver } from "../../map/parts-over";
import type { Bounds } from "@/lib/geo-bounds";
import { coverCanvas } from "@/lib/world-cover";
import type { SmallShape } from "../small-screen";

/** A fit as it was made: the data or the author's view, the page's size, what
 * covered its edges, and the parts in its corners, which the data is kept
 * clear of. The author's view holds the same ground whatever buttons a page
 * has. */
export type LastFit = ({ bounds: Bounds } | { view: CameraViewport }) & {
  size: { width: number; height: number };
  covered: FitPadding | null;
  parts?: PartBox[];
};

/** The camera this fit asks for on a map turned and tilted as `now`. */
function askedFor(fit: LastFit, now: { bearing: number; pitch: number }): FitCamera | null {
  if (!fit.covered) return null;
  const padding = paddingAround(fit.covered, fit.size);
  return "view" in fit ? fitView(fit.view, fit.size, padding, now)
    : fitCamera(fit.bounds, fit.size, paddingBeside(fit.parts ?? [], fit.bounds, fit.size, padding, now), now);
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
  const asked = last && askedFor(last, now);
  if (!asked) return false;
  const fitted = coverCanvas(asked, last.size.height);
  if (Math.abs(fitted.zoom - now.zoom) > NEAR_ZOOM) return false;
  const [x0, y0] = project(asked.lng, fitted.lat);
  const [x1, y1] = project(now.lng, now.lat);
  // The map names its middle between -180 and 180 degrees, a fit may not.
  const across = (x1 - x0) - WORLD * Math.round((x1 - x0) / WORLD);
  return Math.hypot(across, y1 - y0) * 2 ** now.zoom <= NEAR_PIXELS;
}

/** The page's size and what covers it, as they are now. */
function pageNow(page: RefObject<HTMLElement | null>, covered: RefObject<FitPadding | null>) {
  const root = page.current;
  return root ? { size: { width: root.clientWidth, height: root.clientHeight }, covered: covered.current, parts: partsOver(root) } : null;
}

/**
 * How a small page opens and stays framed. A map its author framed opens at
 * what the author's view held, clear of the name and the card; any other is
 * fitted to its data by the map itself. A phone turned with its map as it
 * opened is framed anew: the old middle is under the name or the card in the
 * new shape. A map the reader has moved stays where they put it. Answers with
 * what is told of the map as it mounts.
 */
export function useSmallFraming({
  shape,
  saved,
  fitBounds,
  covered,
  page,
  camera,
  refit,
}: {
  shape: SmallShape | null;
  /** The view the author gave the map; null where it opens on its data. */
  saved: CameraViewport | null;
  fitBounds: Bounds | null;
  covered: RefObject<FitPadding | null>;
  page: RefObject<HTMLElement | null>;
  camera: RefObject<CameraHandle | null>;
  refit: (bounds: Bounds) => void;
}): (map: CameraHandle) => void {
  const last = useRef<LastFit | null>(null);
  const bounds = useRef(fitBounds);
  /** A fit to the data is the map's own to make: it is noted here. */
  const noteFit = useCallback(() => {
    const now = pageNow(page, covered);
    last.current = now && bounds.current ? { bounds: bounds.current, ...now } : null;
  }, [page, covered]);
  const showSaved = useCallback((map: CameraHandle, view: CameraViewport, turn: { bearing: number; pitch: number }) => {
    const now = pageNow(page, covered);
    const fit = now && { view, ...now };
    const asked = fit && askedFor(fit, turn);
    if (!asked) return;
    map.showView(asked);
    last.current = fit;
  }, [page, covered]);

  const was = useRef(shape);
  useEffect(() => {
    const turned = was.current !== null && shape !== null && was.current !== shape;
    was.current = shape;
    const map = camera.current;
    const now = turned ? map?.currentViewport() : undefined;
    const fit = last.current;
    if (!map || !now || !fit || !stillAsFitted(fit, now)) return;
    if ("view" in fit) showSaved(map, fit.view, now);
    else refit([...fit.bounds] as Bounds);
  }, [shape, camera, refit, showSaved]);

  useEffect(() => {
    bounds.current = fitBounds;
    noteFit();
  }, [fitBounds, noteFit]);

  return useCallback((map: CameraHandle) => {
    // The map makes a fit it was asked for as it mounts.
    if (bounds.current) noteFit();
    else if (saved) showSaved(map, saved, saved);
  }, [saved, noteFit, showSaved]);
}
