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

/** What somebody picked. What they did not touch is not in it, down to the
 * single control: what another window chose for the others is not theirs. */
export interface Picked {
  theme?: PublishedTheme;
  viewerControls?: Partial<ViewerControls>;
}
export const NOTHING_PICKED: Picked = {};

/** What was picked before, with what is picked now over it. */
export const alsoPicked = (before: Picked, now: Picked): Picked => ({
  ...before, ...now,
  ...(now.viewerControls && { viewerControls: { ...before.viewerControls, ...now.viewerControls } }),
});

/** What is picked by now and was not sent, or was picked otherwise since. */
export function notSent({ theme, viewerControls }: Picked, sent: Picked): Picked {
  const controls = Object.entries(viewerControls ?? {}).filter(([key, on]) => sent.viewerControls?.[key as keyof ViewerControls] !== on);
  return {
    ...(theme && theme !== sent.theme && { theme }),
    ...(controls.length > 0 && { viewerControls: Object.fromEntries(controls) }),
  };
}

/** What a draft would be published with: what was picked, else what is saved,
 * else the mode the app is in now, and every control. */
export const draftChoices = (picked: Picked, saved: SavedChoices | null, composing: PublishedTheme): ReaderChoices => ({
  theme: picked.theme ?? saved?.theme ?? composing,
  viewerControls: { ...(saved?.viewerControls ?? EVERY_CONTROL), ...picked.viewerControls },
});
