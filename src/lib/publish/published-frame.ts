import {
  normalizeViewerControls,
  type Layer,
  type MapRecord,
  type PublishedTheme,
  type ViewerControls,
} from "@/lib/metadata/maps";
import { readerStyleUrl } from "@/lib/basemap";
import {
  autoBasemapUrlForTheme,
  basemapFollowsTheme,
  basemapOverrideUrl,
  resolveBasemapAttribution,
  resolveBasemapKind,
  resolveBasemapUrl,
} from "@/lib/basemap-offer";
import type { PublishedView } from "./publish-service";

/** A published map's answer without what is drawn from data: its layers and
 * its timeline. */
export type PublishedFrame = Omit<PublishedView, "layers" | "timeline">;

/** The frame, from the map as stored and this instance's basemaps. Nothing is
 * evaluated for it, so an answer's tag names it whole (publication-tag.ts).
 * `token` is the publication it goes out under, or null for a signed-in
 * person, who fetches a style the instance serves at the app's own address. */
export function publishedFrame(
  map: MapRecord,
  layers: Layer[],
  publishedTheme: PublishedTheme | null,
  viewerControls: ViewerControls | null,
  token: string | null,
): PublishedFrame {
  // The authored default: earlier publications read dark. A
  // theme-following Auto basemap resolves by that default for the first
  // render and ships both outcomes for the reader toggle; explicit choices
  // and overridden Auto stay fixed. Kind and attribution need no per-theme
  // variants — Auto only moves between the bundled OpenFreeMap vector
  // styles, which share both.
  const theme = publishedTheme ?? "dark";
  // A custom style wins outright and is fixed in both themes; absent one,
  // every existing key/Auto rule stands unchanged. Its credit is the
  // snapshot captured at save time — the only truthful line when the
  // style itself cannot be read later — never the OpenFreeMap fallback.
  // Kind reads as vector so the group toggles stay live for whatever
  // groups the loaded style actually yields.
  const custom = map.customBasemap;
  const followsTheme = !custom && basemapFollowsTheme(map.basemap);
  return {
    name: map.name,
    viewport: map.viewport,
    theme,
    // A reader is not signed in: a style the instance serves itself
    // (Satellite) is named at this publication's own address.
    basemapUrl: custom
      ? custom.url
      : followsTheme
        ? autoBasemapUrlForTheme(theme)
        : token === null
          ? resolveBasemapUrl(map.basemap)
          : readerStyleUrl(resolveBasemapUrl(map.basemap), token),
    basemapForTheme: followsTheme
      ? {
          light: autoBasemapUrlForTheme("light"),
          dark: autoBasemapUrlForTheme("dark"),
        }
      : null,
    basemapKey: map.basemap,
    customBasemap: custom,
    basemapPinned: basemapOverrideUrl() !== null,
    basemapKind: custom ? "vector" : resolveBasemapKind(map.basemap),
    basemapAttribution: custom
      ? custom.attribution
      : resolveBasemapAttribution(map.basemap),
    basemapLayers: map.basemapLayers,
    note: map.note,
    legendCorner: map.legendCorner,
    legendOrder: map.legendOrder,
    // A widget whose layer drifted away degrades to absence, never an
    // error — the published page must keep rendering (the rule). Notes
    // carry no layer and always ship when visible.
    widgets: map.widgetsPublished
      ? map.widgets.filter(
          (w) =>
            w.visible &&
            (w.layerId === null || layers.some((l) => l.id === w.layerId)),
        )
      : [],
    viewerControls: normalizeViewerControls(viewerControls),
  };
}
