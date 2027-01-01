"use client";

import { useLayoutEffect, type RefObject } from "react";

/** Between a pop-up and its point, as its stylesheet draws it. */
const POINT_GAP = 14;
const EDGE = 8;
/** Between a pop-up and the name above it, or the page's foot below. */
const AIR = 6;

/** A pop-up beside the buttons is never narrower than this. */
const LEAST_WIDTH = 180;

interface Room {
  left: number;
  right: number;
  /** Where the page's name ends, and the page. */
  top: number;
  bottom: number;
  /** The map's buttons, at the left. */
  buttons: { right: number; bottom: number };
  /** The builder's own buttons, at the right. */
  far?: { left: number; bottom: number };
}

/** Where a pop-up of this size stands for a point: its middle, whether it is
 * under the point, and how far it comes up from there. On a low page a tall
 * one has room on neither side, so it covers its point rather than end below
 * the screen. `room` is what the page leaves it. */
export function popupPlace(
  point: { x: number; y: number },
  size: { width: number; height: number },
  room: Room,
): { x: number; below: boolean; up: number } {
  const half = size.width / 2;
  const highest = room.top + AIR;
  const over = point.y - POINT_GAP - size.height;
  const below = over < highest;
  const under = point.y + POINT_GAP;
  const up = below ? Math.max(0, under - Math.max(highest, room.bottom - AIR - size.height)) : 0;
  const head = below ? under - up : over;
  const left = head < room.buttons.bottom ? room.buttons.right : room.left;
  const right = room.far && head < room.far.bottom ? room.far.left : room.right;
  // Its beginning and its close come before its place over the point, and the
  // close, at the right, before the beginning.
  return { x: Math.min(right - EDGE - half, Math.max(left + EDGE + half, point.x)), below, up };
}

/** The widest a pop-up may be and still stand beside the buttons. */
export const popupWidth = (room: Room): number => Math.max(LEAST_WIDTH, (room.far?.left ?? room.right) - room.buttons.right - 2 * EDGE);

/** The highest it may be and still end inside the page. */
export const popupHeight = (room: Room): number => room.bottom - room.top - 2 * AIR;

/** The parts that lie over the map on a small published page, and in the
 * builder on a phone. */
const SMALL_PAGES = [
  { page: "[data-viewer-small]", name: "header", buttons: "[data-viewer-controls]", side: "[data-viewer-card][data-side]", foot: null, far: null },
  {
    page: "[data-builder-phone]",
    name: "[data-builder-top]",
    buttons: '[data-builder-buttons="left"]',
    side: "[data-builder-pane][data-side]",
    foot: "[data-builder-pane]:not([data-side])",
    far: '[data-builder-buttons="right"]',
  },
] as const;

/**
 * Keeps a pop-up inside a small page, whose edges are never far from a point:
 * with half of it off the screen its close would be gone too, and the map's
 * buttons lie over whatever is under them. On every other surface it stays
 * centred over its point. `opened` is what makes it higher or lower while its
 * point stays.
 */
export function usePopupInFrame(ref: RefObject<HTMLElement | null>, point: { x: number; y: number } | null, opened?: unknown): void {
  useLayoutEffect(() => {
    const popup = ref.current;
    const parts = popup && SMALL_PAGES.find(({ page }) => popup.closest(page));
    const page = parts && popup.closest(parts.page);
    if (!popup || !page || !point) return;
    const frame = page.getBoundingClientRect();
    const box = (selector: string | null) => (selector ? page.querySelector(selector)?.getBoundingClientRect() : undefined);
    const buttons = box(parts.buttons);
    const far = box(parts.far);
    const room: Room = {
      left: 0,
      right: (box(parts.side)?.left ?? frame.right) - frame.left,
      top: (box(parts.name)?.bottom ?? frame.top) - frame.top,
      bottom: (box(parts.foot)?.top ?? frame.bottom) - frame.top,
      buttons: { right: (buttons?.right ?? frame.left) - frame.left, bottom: (buttons?.bottom ?? frame.top) - frame.top },
      far: far && { left: far.left - frame.left, bottom: far.bottom - frame.top },
    };
    popup.style.maxWidth = `min(300px, ${popupWidth(room)}px)`;
    popup.style.maxHeight = `${popupHeight(room)}px`;
    const { x, below, up } = popupPlace(point, { width: popup.offsetWidth, height: popup.offsetHeight }, room);
    popup.style.left = `${x}px`;
    popup.style.top = `${point.y - up}px`;
    popup.toggleAttribute("data-below", below);
  }, [ref, point, opened]);
}
