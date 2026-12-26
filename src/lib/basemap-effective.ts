/**
 * One effective-basemap derivation for every host — the builder canvas,
 * the published view's assembly, the export preview and the server
 * export page previously each restated it. A custom style wins outright
 * and is fixed in both themes; absent one, the existing rules stand
 * unchanged: an explicit key is itself, Auto follows the theme unless
 * the deployment override pins it. Custom kind reads as vector so the
 * group toggles stay live for whatever groups the loaded style actually
 * yields; custom credit is the saved snapshot, never the OpenFreeMap
 * fallback. A key the instance does not draw (Satellite removed, or its
 * template unreadable) draws the deployment default and claims that
 * default's credit, as the server credits it. Dependency-free beyond the
 * basemap domain — reaches the client bundle.
 */

import {
  BUILT_IN_ATTRIBUTION,
  BUILT_IN_STYLES,
  type AttributionLine,
  type BasemapStyle,
  type BasemapKey,
  type BasemapKind,
} from "./basemap";
import type { CustomBasemap } from "./metadata/maps";

export interface EffectiveBasemap {
  /** Null for a built-in style that has no address on this instance: the
   * map draws its data on the plain background. */
  url: string | null;
  kind: BasemapKind;
  attribution: AttributionLine[];
  /** True when the custom style decided the answer. */
  custom: boolean;
  /** True when the answer follows the theme: a genuine Auto —
   * no custom style, no key, no deployment override. Such a map carries
   * one card image per theme; every other map keeps one. */
  followsTheme: boolean;
  /** The tone of the style answered, which labels follow while it draws. */
  labelTone: "light" | "dark";
}

/** Whether the basemap a map draws is light or dark, for what is drawn
 * straight onto it with no card of its own, so it reads against the map
 * rather than the page. The Dark and Light styles are the two tones
 * themselves, Streets is a light style in both themes, and Auto follows the
 * theme. A custom style wins over the key it was put on; it, Satellite and
 * a deployment's own style carry no tone here, so they take the theme's. */
export function basemapTone(args: {
  key: BasemapKey | null;
  /** Whether a custom style is drawn, which wins over the key. */
  custom: boolean;
  theme: "light" | "dark";
}): "light" | "dark" {
  if (args.custom) return args.theme;
  if (args.key === "dark" || args.key === "light") return args.key;
  if (args.key === "streets") return "light";
  return args.theme;
}

/**
 * The tone a map's labels follow: that of the basemap actually drawn under
 * them. It differs from {@link basemapTone} where labels know more than the
 * credit does: Satellite imagery is dark (it has no names of its own, and
 * light text on a dark rim is what reads over a photo), and a key this
 * instance does not draw takes the tone of what is drawn instead, the
 * deployment default: its own style, whose tone is not known, else the Dark
 * style. A custom style and a deployment's own style take the surface's
 * theme, as Auto does. Without a list of what the instance draws, the key
 * is read as drawn.
 */
export function labelBasemapTone(args: {
  key: BasemapKey | null;
  /** Whether a custom style is drawn, which wins over the key. */
  custom: boolean;
  /** The surface's theme: the person's in the workspace, the reader's on
   * a published map, the appearance of a server image. */
  theme: "light" | "dark";
  /** The styles this instance draws; a key not among them draws the
   * deployment default. */
  basemaps?: readonly Pick<BasemapStyle, "key">[];
  /** Whether the deployment's own style is set: it pins Auto, and it is
   * the default a key without a style draws. */
  overridden?: boolean;
}): "light" | "dark" {
  const { key, custom, theme } = args;
  if (custom) return theme;
  if (key !== null && args.basemaps && !args.basemaps.some((b) => b.key === key)) {
    // The deployment default is the first built-in style unless the
    // deployment sets its own.
    return args.overridden ? theme : labelBasemapTone({ key: BUILT_IN_STYLES[0].key, custom: false, theme });
  }
  if (key === "satellite") return "dark";
  return basemapTone({ key, custom: false, theme });
}

/** The tone labels take over what a canvas drew: its style's tone, or the
 * surface's theme where the style could not load and the canvas drew its
 * plain background instead, which takes that theme's colour. */
export function drawnLabelTone(
  style: "light" | "dark",
  theme: "light" | "dark",
  offline: boolean,
): "light" | "dark" {
  return offline ? theme : style;
}

/** What a basemap picker says on a map on Satellite where this instance
 * draws no imagery (none set up, or its template unreadable): the map is
 * drawn on the deployment default instead, and credited as that default. */
export const IMAGERY_MISSING_NOTE =
  "No satellite imagery is available on this instance, so this map shows the default style.";

/** Whether a map's choice is Satellite while this instance draws no
 * imagery. A style hidden from the pickers is still drawn, so it counts as
 * there; a custom style wins over the key, so under one nothing is missing. */
export function imageryMissing(args: {
  key: BasemapKey | null;
  custom: boolean;
  basemaps: BasemapStyle[];
}): boolean {
  return !args.custom && args.key === "satellite" && !args.basemaps.some((b) => b.key === "satellite");
}

/** The deployment default's credit: the deployment style's configured
 * credit when it sets one (none configured claims nothing), else the
 * built-in credit. */
function defaultCredit(overrideUrl: string | null, overrideAttribution: AttributionLine[] | undefined): AttributionLine[] {
  return overrideUrl ? (overrideAttribution ?? []) : BUILT_IN_ATTRIBUTION;
}

export function effectiveBasemap(args: {
  key: BasemapKey | null;
  custom: CustomBasemap | null;
  /** The theme Auto follows. */
  theme: "light" | "dark";
  /** Deployment override (DEZFIL_BASEMAP_URL), server-injected. */
  overrideUrl: string | null;
  /** The deployment default, server-injected — the last resort. Null while
   * it is a built-in style that has no address. */
  defaultUrl: string | null;
  /** The styles this instance draws, server-injected: only the server knows
   * where the built-in ones are loaded from and whether imagery is
   * configured. */
  basemaps: BasemapStyle[];
  /** The credit for a deployment override, server-injected. Absent, an
   * override claims nothing rather than crediting the built-in provider. */
  overrideAttribution?: AttributionLine[];
}): EffectiveBasemap {
  const { key, custom, theme, overrideUrl, defaultUrl, basemaps } = args;
  // A style of the list with no address stays the answer: the default is
  // for a key the instance does not draw, and taking it here would move a
  // map to the deployment's own style.
  const listed = (style: BasemapStyle | undefined) => (style ? style.url : defaultUrl);
  const labelTone = labelBasemapTone({ key, custom: custom !== null, theme, basemaps, overridden: overrideUrl !== null });
  if (custom) {
    return {
      url: custom.url,
      kind: "vector",
      attribution: custom.attribution,
      custom: true,
      followsTheme: false,
      labelTone,
    };
  }
  if (key) {
    const chosen = basemaps.find((b) => b.key === key);
    return {
      url: listed(chosen),
      kind: chosen?.kind ?? "vector",
      attribution: chosen?.attribution ?? defaultCredit(overrideUrl, args.overrideAttribution),
      custom: false,
      followsTheme: false,
      labelTone,
    };
  }
  return {
    url: overrideUrl ?? listed(basemaps.find((b) => b.key === theme)),
    kind: "vector",
    attribution: defaultCredit(overrideUrl, args.overrideAttribution),
    custom: false,
    followsTheme: overrideUrl === null,
    labelTone,
  };
}
