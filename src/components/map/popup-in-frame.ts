"use client";

import { useLayoutEffect, type RefObject } from "react";

/** Between a pop-up and its point, as its stylesheet draws it. */
const POINT_GAP = 14;
const EDGE = 8;
const UNDER_NAME = 6;

/** A pop-up beside the buttons is never narrower than this. */
const LEAST_WIDTH = 180;

interface Room {
  left: number;
  right: number;
  /** Where the page's name ends. */
  top: number;
  /** The map's buttons, at the left. */
  buttons: { right: number; bottom: number };
}

/** Where a pop-up of this size stands for a point: its middle, and whether
 * it is under the point. `room` is what the page leaves it. */
export function popupPlace(
  point: { x: number; y: number },
  size: { width: number; height: number },
  room: Room,
): { x: number; below: boolean } {
  const half = size.width / 2;
  const below = point.y - size.height - POINT_GAP < room.top + UNDER_NAME;
  const head = below ? point.y + POINT_GAP : point.y - POINT_GAP - size.height;
  const left = head < room.buttons.bottom ? room.buttons.right : room.left;
  // Its beginning and its close come before its place over the point, and the
  // close, at the right, before the beginning.
  return { x: Math.min(room.right - EDGE - half, Math.max(left + EDGE + half, point.x)), below };
}

/** The widest a pop-up may be and still stand beside the buttons. */
export const popupWidth = (room: Room): number => Math.max(LEAST_WIDTH, room.right - room.buttons.right - 2 * EDGE);

/**
 * Keeps a pop-up inside a small published page, whose edges are never far
 * from a point: with half of it off the screen its close would be gone too,
 * and the map's buttons lie over whatever is under them. On every other
 * surface it stays centred over its point.
 */
export function usePopupInFrame(ref: RefObject<HTMLElement | null>, point: { x: number; y: number } | null): void {
  useLayoutEffect(() => {
    const popup = ref.current;
    const page = popup?.closest("[data-viewer-small]");
    if (!popup || !page || !point) return;
    const frame = page.getBoundingClientRect();
    const box = (selector: string) => page.querySelector(selector)?.getBoundingClientRect();
    const buttons = box("[data-viewer-controls]");
    const room: Room = {
      left: 0,
      right: (box("[data-viewer-card][data-side]")?.left ?? frame.right) - frame.left,
      top: (box("header")?.bottom ?? frame.top) - frame.top,
      buttons: { right: (buttons?.right ?? frame.left) - frame.left, bottom: (buttons?.bottom ?? frame.top) - frame.top },
    };
    popup.style.maxWidth = `min(300px, ${popupWidth(room)}px)`;
    const { x, below } = popupPlace(point, { width: popup.offsetWidth, height: popup.offsetHeight }, room);
    popup.style.left = `${x}px`;
    popup.toggleAttribute("data-below", below);
  }, [ref, point]);
}
