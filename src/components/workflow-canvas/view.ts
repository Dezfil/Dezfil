import type { FitViewOptions } from "@xyflow/react";

/**
 * The reference's measures for the view (reference 13): the zoom range, fit's
 * padding and ceiling, and what the canvas writes at which zoom.
 */
export const MIN_ZOOM = 0.18;
export const MAX_ZOOM = 2.2;
/** Words on the canvas are never smaller than this on the screen, in px. So
 * they take more of the canvas as it shrinks, and below a zoom they go. */
export const TEXT_MIN = 11;
/** Below this one a column that Arrange laid out has no room under a tile for
 * two lines: the name stays and what stands under it goes, a note's prose too. */
export const FAR_ZOOM = 0.6;
/** Below this one it has no room for the name either. */
export const BARE_ZOOM = 0.3;

/** How much the canvas writes: everything, the names alone, or nothing beside
 * what a note is headed with. A tile pointed at, focused or selected always
 * shows all its words. */
export type Detail = "near" | "far" | "bare";
export const detailAt = (zoom: number): Detail => (zoom < BARE_ZOOM ? "bare" : zoom < FAR_ZOOM ? "far" : "near");

/** The smallest size of a word in the canvas's own units, which the zoom
 * then scales. */
export const leastText = (zoom: number): number => TEXT_MIN / zoom;

/** How far a name may reach past its tile on either side, on the screen: the
 * fit leaves this much free beside the first and the last column. */
export const NAME_REACH = 40;

/** Fit's padding: the reference's 56px, and in the full view measured from the
 * area the pane leaves free (its right edge plus the gutter, 438) and from the
 * band's column at the screen's foot, so the last row never lands under it
 * (reference 13's free rect). On the left the column of buttons stands in the
 * way, 38 wide at that area's edge and 16 inside the framed card's: the first
 * tile keeps 44 off it in both views, so no name starts under a button.
 * `reserve` is what the band keeps at the foot in full view. `helperRight` is
 * what the assistant pane takes on the right when it overlays the canvas, and
 * what a shifted panel moved by: the fit keeps out from under both.
 * `railShift` is what the always-open rail moved the pane right by, which
 * the full view's free area loses on its left; the framed card moves with
 * the pane and keeps its own insets. */
export function fitOptions(view: "full" | "framed", panel = false, reserve = 0, helperRight = 0, railShift = 0): FitViewOptions {
  // An open panel takes the right edge: the fit keeps out from under it.
  const right: `${number}px` = `${(panel ? 386 : 56) + helperRight}px`;
  const padding: FitViewOptions["padding"] =
    view === "full"
      ? { top: "76px", right, bottom: `${56 + reserve}px`, left: `${520 + railShift}px` }
      : { top: "56px", right, bottom: "56px", left: "98px" };
  return { padding, minZoom: MIN_ZOOM, maxZoom: 1.15 };
}
/** The minimap appears at this many visible members, nodes and sources
 * combined. */
export const MINIMAP_AT = 6;
