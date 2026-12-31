import type { PublishedTheme, ViewerControls } from "@/lib/metadata/maps";

/** What a publication lets its readers have: the mode it opens in, and which
 * of the optional controls stand on the page. */
export interface ReaderChoices {
  theme: PublishedTheme;
  viewerControls: ViewerControls;
}

/** How the page's tooltips are when it opens. It says how the page starts, as
 * the mode does, and not what a reader can do. */
export const OPENS_WITH_TOOLTIPS = "tooltips" satisfies keyof ViewerControls;

/** The optional controls in the order they appear on the page: down the map's
 * own column, then the coordinates in the strip below. None is for light and
 * dark: the page goes with the basemap a reader picks. */
export const CONTROL_ROWS: readonly { key: Exclude<keyof ViewerControls, typeof OPENS_WITH_TOOLTIPS>; label: string }[] = [
  { key: "tilt", label: "3D tilt" },
  { key: "fit", label: "Fit to data" },
  { key: "tooltipButton", label: "Tooltip button" },
  { key: "basemap", label: "Basemap picker" },
  { key: "coords", label: "Cursor coordinates" },
];

/** A map that a reader cannot navigate reads as broken, so these two are
 * listed and are nobody's to take away. */
export const ALWAYS_ON = ["Zoom", "North"] as const;
export const ALWAYS_ON_LINE = "Zoom and north are always on.";
export const NEXT_LOAD_LINE = "Changes reach the live link on the next load.";

const EVERY_CONTROL = Object.fromEntries([OPENS_WITH_TOOLTIPS, ...CONTROL_ROWS.map(({ key }) => key)].map((key) => [key, true])) as unknown as ViewerControls;

/** A draft's choices as the server keeps them. */
export interface SavedChoices {
  /** Null while nobody has chosen one. */
  theme: PublishedTheme | null;
  viewerControls: ViewerControls;
}

/** What somebody picked for a draft. What they did not touch is not in it. */
export type Picked = Partial<ReaderChoices>;
export const NOTHING_PICKED: Picked = {};

/** What a draft would be published with: what was picked, else what is saved,
 * else the mode the app is in now, and every control. */
export const draftChoices = (picked: Picked, saved: SavedChoices | null, composing: PublishedTheme): ReaderChoices => ({
  theme: picked.theme ?? saved?.theme ?? composing,
  viewerControls: picked.viewerControls ?? saved?.viewerControls ?? EVERY_CONTROL,
});
