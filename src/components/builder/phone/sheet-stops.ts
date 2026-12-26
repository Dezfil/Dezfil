import { fitView, type FitPadding } from "@/lib/fit-camera";
import type { Viewport } from "@/lib/metadata/maps";
import type { BuilderPhoneShape } from "./builder-phone";

/**
 * The sums behind the builder's card on a phone: the heights it rests at,
 * what it covers of the map, and where the map opens in what is left. All in
 * CSS pixels, none of it reads the page.
 */

/** The card's own distance from the screen's edge. */
export const SHEET_MARGIN = 8;
/** The handle, and under it the row of tabs with its line. */
const HANDLE = 24;
const HEAD = 45;
/** The row with the map's name ends here, with a little air. */
const TOP_ROW = 60;
const TOP_ROW_CLEAR = 66;
/** How much of an upright screen the middle stop takes. */
const MIDDLE = 0.46;
/** The card's width on a phone that lies on its side. */
export const SIDE_WIDTH = 340;
/** Between the map's open part and what covers it. */
const AIR = 16;

/** The heights the card rests at, lowest first: its head alone, the middle
 * with the map in view above it, and the whole screen under the top row. A
 * card at the side has no middle: it hides no more of the map open than shut. */
export function sheetStops(shape: BuilderPhoneShape, frame: number): number[] {
  const low = HANDLE + HEAD;
  return shape === "side"
    ? [low, frame - 2 * SHEET_MARGIN]
    : [low, Math.round(frame * MIDDLE), frame - SHEET_MARGIN - TOP_ROW_CLEAR];
}

/** The height the map makes room for: the card's own up to its middle stop.
 * At the highest it covers the map, and the map stays where it was. */
export function sheetClear(shape: BuilderPhoneShape, stops: readonly number[], at: number): number {
  return shape === "side" ? 0 : Math.min(stops[at], stops[1]);
}

/** What the parts over the map cover of it at each edge. */
export function sheetInsets(shape: BuilderPhoneShape, stops: readonly number[], at: number): FitPadding {
  return {
    top: TOP_ROW,
    left: 0,
    right: shape === "side" ? SIDE_WIDTH + SHEET_MARGIN : 0,
    bottom: shape === "side" ? 0 : sheetClear(shape, stops, at) + AIR,
  };
}

const NOTHING: FitPadding = { top: 0, right: 0, bottom: 0, left: 0 };

/** The author's view as a phone opens it: the ground it holds in a wide
 * window, in the part of this screen that is open. */
export function viewOnPhone(saved: Viewport, size: { width: number; height: number }, covered: FitPadding): Viewport {
  const open = { width: size.width - covered.left - covered.right, height: size.height - covered.top - covered.bottom };
  const turn = { bearing: saved.bearing ?? 0, pitch: saved.pitch ?? 0 };
  return fitView(saved, open, NOTHING, turn) ?? saved;
}

/** Where the card rests, and why. */
export interface SheetRest {
  at: number;
  /** Where it rested before a helper came up in it. */
  before: number;
  /** Tools or the assistant is up in the card. */
  helper: boolean;
  /** The panel has something to say that went wrong. */
  troubled: boolean;
}

export const AT_REST: SheetRest = { at: 0, before: 0, helper: false, troubled: false };

/** A helper that comes up brings the card up with it, and leaves it where it
 * was; trouble brings the panel up, since the lowest stop would hide it. */
export function follow(rest: SheetRest, now: { helper: boolean; troubled: boolean }): SheetRest {
  if (rest.helper === now.helper && rest.troubled === now.troubled) return rest;
  let { at, before } = rest;
  if (now.helper && !rest.helper) {
    before = at;
    at = Math.max(at, 1);
  }
  if (!now.helper && rest.helper) at = before;
  if (now.troubled && !rest.troubled) {
    before = Math.max(before, 1);
    at = Math.max(at, 1);
  }
  return { at, before, ...now };
}
