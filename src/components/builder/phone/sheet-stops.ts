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
/** How much of an upright screen the middle stop takes, and the least of it
 * that holds the assistant's field with its Send under it: in a low window,
 * as a phone's keyboard leaves one, that is more than half. */
const MIDDLE = 0.46;
const LEAST_MIDDLE = 250;
/** The card's width on a phone that lies on its side. */
export const SIDE_WIDTH = 340;
/** Between the map's open part and what covers it. */
const AIR = 16;

/** The heights the card rests at, lowest first: its head alone, the middle
 * with the map in view above it, and the whole screen under the top row. A
 * card at the side has no middle: it hides no more of the map open than shut. */
export function sheetStops(shape: BuilderPhoneShape, frame: number): number[] {
  const low = HANDLE + HEAD;
  if (shape === "side") return [low, frame - 2 * SHEET_MARGIN];
  const high = frame - SHEET_MARGIN - TOP_ROW_CLEAR;
  return [low, Math.min(high, Math.max(LEAST_MIDDLE, Math.round(frame * MIDDLE))), high];
}

/** What a helper that comes up in the card has of its height. */
export const underHandle = (height: number): number => height - HANDLE;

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
    bottom: sheetClear(shape, stops, at) + AIR,
  };
}

/** What covers the map at each edge: the card and the row on a phone, and in a
 * wide window the header, the panel and the helpers beside the map's own. */
export function stageCovers(sheet: { covered: FitPadding } | null, edges: { left: number; right: number }): FitPadding {
  // Both edges read from the properties that define them, never repeated
  // here: a thirteenth copy of the number is how the camera ends up framing a
  // layout that no longer exists. They arrive as one commit.
  return sheet?.covered ?? { top: 62, right: edges.right, bottom: 14, left: edges.left };
}

/** At the foot of the screen the card covers the time strip from its middle
 * stop on. At the side it stands beside it. */
export const coversTimeline = (sheet: { shape: BuilderPhoneShape; at: number }): boolean =>
  sheet.shape === "foot" && sheet.at > 0;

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
  /** What the panel has to say that went wrong, a line for each. */
  trouble: string;
  /** What the map has to say over itself, a line for each. */
  overMap: string;
}

export const AT_REST: SheetRest = { at: 0, before: 0, helper: false, trouble: "", overMap: "" };

/** What the builder has to say, by where it says it. */
export type SheetNews = Pick<SheetRest, "trouble" | "overMap">;

const isNew = (told: string, now: string) => now.split("\n").some((line) => line !== "" && !told.split("\n").includes(line));

/** A helper that comes up brings the card up with it, and leaves it where it
 * was; trouble the panel has not told yet brings it up, since the lowest stop
 * would hide it; and what the map says over itself brings it down, since it
 * would cover that. */
export function follow(rest: SheetRest, now: { helper: boolean } & SheetNews): SheetRest {
  if (rest.helper === now.helper && rest.trouble === now.trouble && rest.overMap === now.overMap) return rest;
  let { at, before } = rest;
  if (now.helper && !rest.helper) {
    before = at;
    at = Math.max(at, 1);
  }
  if (!now.helper && rest.helper) at = before;
  if (isNew(rest.trouble, now.trouble)) {
    before = Math.max(before, 1);
    at = Math.max(at, 1);
  }
  if (isNew(rest.overMap, now.overMap)) at = 0;
  return { at, before, ...now };
}
