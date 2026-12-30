"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether a page is small, and which way its card stands: at the foot of an
 * upright phone, at the side of one that lies on its side. The published page
 * and the map builder ask it, each with the width it calls narrow.
 *
 * The size of the frame decides, not the device: a frame in somebody's page
 * and a narrow window have the phone's trouble. A wide low frame has room
 * enough.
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

/** Under this width a marked embed has a phone's form as well. */
const EMBED_NARROW = 900;

/**
 * The published page's own rule. Whatever is small is small in an embed too.
 * A marked embed that is not is still a picture in somebody's text, where the
 * cards of a wide page would lie over half of its map: under 900 wide it has
 * one card, at the side of a frame wider than high and at the foot of any
 * other, where a card at the side would leave a strip of map. The size and the
 * mark decide alone, so a map keeps its form when its author adds a legend.
 */
export function viewerShape(
  size: { width: number | undefined; height: number | undefined },
  embedded: boolean,
): SmallShape | null {
  const shape = smallShape(size);
  if (shape || !embedded || !size.width || !size.height || size.width >= EMBED_NARROW) return shape;
  return size.width > size.height ? "side" : "foot";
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

/** The shape the page is in now, kept as the frame is resized or turned. */
export function useSmallScreen(embedded: boolean): SmallShape | null {
  return useSyncExternalStore(onPageResize, () => viewerShape(pageSize(), embedded), () => null);
}
