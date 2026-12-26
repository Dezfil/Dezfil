"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether a page is small, and which way its card stands: at the foot of an
 * upright phone, at the side of one that lies on its side. The published page
 * and the map builder ask it, each with the width it calls narrow.
 *
 * The size of the frame decides, not the device: an embed and a narrow
 * window have the phone's trouble. The app's own embed code is 480 high, so
 * the low rule ends under that, and a wide low frame has room enough.
 */
export type SmallShape = "foot" | "side";

const NARROW = 640;
const LOW = 480;
/** A low frame this wide holds the desktop's corners side by side. */
const LOW_BUT_WIDE = 960;
/** Under this width a card at the side would leave no map beside it. */
const SIDE_MIN_WIDTH = 480;

export function smallShape(
  { width, height }: { width: number | undefined; height: number | undefined },
  narrow = NARROW,
  /** Whether a frame that is low, and not narrow, counts as small. */
  lowCounts = true,
): SmallShape | null {
  if (!width || !height) return null;
  const low = height < LOW && width < LOW_BUT_WIDE;
  if (width >= narrow && !(low && lowCounts)) return null;
  return low && width > height && width >= SIDE_MIN_WIDTH ? "side" : "foot";
}

export function onPageResize(changed: () => void): () => void {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
}

/** The page's own size: its layout viewport, which a pinch does not change. */
export function pageSize(): { width: number; height: number } {
  const { clientWidth, clientHeight } = document.documentElement;
  return { width: clientWidth, height: clientHeight };
}

const shapeNow = () => smallShape(pageSize());

/** The shape the page is in now, kept as the frame is resized or turned. */
export function useSmallScreen(): SmallShape | null {
  return useSyncExternalStore(onPageResize, shapeNow, () => null);
}
