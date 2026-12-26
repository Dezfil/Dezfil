"use client";

import { useSyncExternalStore } from "react";
import { onPageResize, pageSize, smallShape, type SmallShape } from "../../viewer/small-screen";

/**
 * Under this width the map beside the builder's panel would be narrower than
 * the panel. There the map takes the screen, and the panel is a card over it.
 */
const NARROW = 760;

export type BuilderPhoneShape = SmallShape;

/** The builder's shape in a window of this size; null where it has room for
 * the panel and the map side by side. */
export const builderPhoneShape = (size: { width: number; height: number }): BuilderPhoneShape | null =>
  smallShape(size, NARROW);

/** The shape now, for an event that needs it outside of a render. */
export const builderPhoneNow = (): BuilderPhoneShape | null =>
  typeof document === "undefined" || !document.documentElement ? null : builderPhoneShape(pageSize());

/** The shape the builder is in now, kept as the window is resized or turned. */
export function useBuilderPhone(): BuilderPhoneShape | null {
  return useSyncExternalStore(onPageResize, builderPhoneNow, () => null);
}

/** One side of the page, as it is now. */
export function usePageSide(side: "width" | "height"): number {
  return useSyncExternalStore(onPageResize, () => pageSize()[side], () => 0);
}
