"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether a published page is small, and which way its card stands: at the
 * foot of an upright phone, at the side of one that lies on its side.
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

export function smallShape({ width, height }: { width: number | undefined; height: number | undefined }): SmallShape | null {
  if (!width || !height) return null;
  const low = height < LOW && width < LOW_BUT_WIDE;
  if (!low && width >= NARROW) return null;
  return low && width > height && width >= SIDE_MIN_WIDTH ? "side" : "foot";
}

function onResize(changed: () => void): () => void {
  window.addEventListener("resize", changed);
  return () => window.removeEventListener("resize", changed);
}

/** The page's own size: its layout viewport, which a pinch does not change. */
function shapeNow(): SmallShape | null {
  const { clientWidth, clientHeight } = document.documentElement;
  return smallShape({ width: clientWidth, height: clientHeight });
}

/** The shape the page is in now, kept as the frame is resized or turned. */
export function useSmallScreen(): SmallShape | null {
  return useSyncExternalStore(onResize, shapeNow, () => null);
}
