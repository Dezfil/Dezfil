import type { PublishedTheme, ViewerControls } from "@/lib/metadata/maps";

/** What a publication lets its readers have: the mode it opens in, and which
 * of the optional controls stand on the page. */
export interface ReaderChoices {
  theme: PublishedTheme;
  viewerControls: ViewerControls;
}

/** The optional controls in the order they appear on the page: down the map's
 * own column, then the coordinates in the strip below. None is for light and
 * dark: the page goes with the basemap a reader picks. */
export const CONTROL_ROWS: readonly { key: keyof ViewerControls; label: string }[] = [
  { key: "tilt", label: "3D tilt" },
  { key: "fit", label: "Fit to data" },
  { key: "basemap", label: "Basemap picker" },
  { key: "coords", label: "Cursor coordinates" },
];

/** A map that a reader cannot navigate reads as broken, so these two are
 * listed and are nobody's to take away. */
export const ALWAYS_ON = ["Zoom", "North"] as const;
export const ALWAYS_ON_LINE = "Zoom and north are always on.";
export const NEXT_LOAD_LINE = "Changes reach the live link on the next load.";

const EVERY_CONTROL = Object.fromEntries(CONTROL_ROWS.map(({ key }) => [key, true])) as unknown as ViewerControls;

/** What somebody picked for a draft. What they did not touch is not in it. */
export type Picked = Partial<ReaderChoices>;
export const NOTHING_PICKED: Picked = {};

/** What a draft would be published with: what was picked, else the mode the
 * app is in now, and every control. */
export const draftChoices = (picked: Picked, composing: PublishedTheme): ReaderChoices =>
  ({ theme: picked.theme ?? composing, viewerControls: picked.viewerControls ?? EVERY_CONTROL });
