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
 * the panel and the map side by side. A low window has the phone's form only
 * under a finger: on a laptop it is a browser's zoom, and what a phone leaves
 * out would be missing there. */
export const builderPhoneShape = (size: { width: number; height: number }, finger: boolean): BuilderPhoneShape | null =>
  smallShape(size, NARROW, finger);

/** The main pointer is a finger, not a mouse. */
const finger = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

/** The shape now, for an event that needs it outside of a render. */
export const builderPhoneNow = (): BuilderPhoneShape | null =>
  typeof document === "undefined" || !document.documentElement ? null : builderPhoneShape(pageSize(), finger());

/** Whether whoever types now does so on the keys of a phone's screen, which
 * cover half of the page. A narrow window at a desk has the phone's form too. */
export const keysOnScreen = (): boolean => builderPhoneNow() !== null && finger();

/** The shape the builder is in now, kept as the window is resized or turned. */
export function useBuilderPhone(): BuilderPhoneShape | null {
  return useSyncExternalStore(onPageResize, builderPhoneNow, () => null);
}

/** One side of the page on a phone, as it is now; 0 in a wide window, whose
 * every step of a resize would else draw the whole builder again. */
export function usePageSide(side: "width" | "height"): number {
  return useSyncExternalStore(onPageResize, () => (builderPhoneNow() === null ? 0 : pageSize()[side]), () => 0);
}
