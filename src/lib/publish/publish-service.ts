import type { DatasetScope } from "@/lib/query/access";
import { publishedTileAccess, type TileAccess } from "@/lib/tiles/access";
import { publishedMessage } from "@/lib/api/error-catalogue";
import type {
  CustomBasemap,
  Layer,
  MapRecord,
  MapNote,
  PublishedTheme,
  ViewerControls,
  Viewport,
} from "@/lib/metadata/maps";
import type { BasemapLayers } from "@/lib/basemap-layers";
import type { Corner } from "@/lib/corners";
import type { MapTimeline } from "@/lib/timeline";
import {
  renderLayer,
  layerFieldStats,
  type LayerRenderData,
} from "@/lib/layer-service";
import type { BasemapKey, BasemapKind, AttributionLine } from "@/lib/basemap";
import type { LayerStyle } from "@/lib/style/style";
import { fallbackLabelTone, withLabelFallbacks } from "@/lib/style/label-recipe";
import {
  isOdViz,
  type LayerViz,
  type LegendAttrs,
} from "@/lib/viz";
import { liveFilters, liveDim, type LiveDim } from "@/lib/live-filters";
import { isBoundedOutcome } from "@/lib/query/bounded";
import type { MapWidget } from "@/lib/widgets";
import { settledLayers } from "@/lib/query/settled-sql";
import { publishedFrame } from "./published-frame";
import { newTurns, pressedQuery } from "./pressed-query";
import { resolvePublishedAnswer, viewIn, type PublishedAnswer } from "./publication-resolution";
import type { Outcome } from "./shared-drawing";
import { dockedWindow } from "./reader-window";
import type { Holds } from "./publication-tag";
import { publishedLegendText, publishedStyle } from "./published-style";
import type { LegendLabels } from "@/lib/style/legend-keys";
export { invalidatePublishedToken, resetPublishCache } from "./publication-resolution";
export { getPublicationState, publishMap, unpublishMap, assertNotUsingPublishTokenAsAuth,
  type PublishState, type PublicationState, type PublishSettings } from "./publication-state";

export interface PublishedLayer {
  id: string;
  name: string;
  /** Ready to draw: an aggregated layer's fill is already the cell fill. */
  style: LayerStyle;
  visible: boolean;
  tooltip: string[] | null;
  /** Fields for the click pop-up; null = automatic. */
  popup: string[] | null;
  inLegend: boolean;
  /** The viewer needs the viz for client-drawn types (heatmap). */
  viz: LayerViz;
  legendTitle: string | null;
  legendLabels: (string | null)[] | null;
  /** The labels of the lines the page's legend shows, by their keys; absent
   * where there are none. */
  legendLabelsByKey?: LegendLabels;
  legendAttrs: LegendAttrs | null;
  render: LayerRenderData;
  /** The layer's live filters, resolved: the render ships
   * without them and the viewer enforces these settled ranges client-side.
   * Empty when every filter is already applied in the SQL. */
  liveFilters: LiveDim[];
}

/** Everything the viewer's timeline widget needs — resolved
 * server-side so the published page calls no further APIs. */
export interface PublishedTimeline {
  layerId: string;
  field: string;
  speed: number;
  /** The settled window — the docked filter's bounds; null = open-ended. */
  window: { min: string | null; max: string | null };
  /** Full extent of the field (ISO-8601, as stored). */
  extent: { min: string; max: string };
  /** The field holds days with no time of day: the window is whole days. */
  wholeDays?: boolean;
  /** Row counts over equal-width bins across the extent — the histogram. */
  bins: number[];
}

export interface PublishedView {
  name: string;
  viewport: Viewport;
  /** The authored default theme; a publication from before
   * reads dark until published anew. */
  theme: PublishedTheme;
  /** Resolved basemap style URL for the authored theme — the published
   * page's first render uses exactly this. Null for a built-in style with
   * no address on this instance: the data draws on the plain background. */
  basemapUrl: string | null;
  /** Non-null when the basemap follows the page's mode (a genuine
   * Auto with no deployment override): the style for each. Fixed choices and
   * overridden Auto stay on basemapUrl in both themes. It stays a pair
   * where the built-in styles have no address, both sides null. */
  basemapForTheme: { light: string | null; dark: string | null } | null;
  /** The authored basemap choice; null = Auto. The reader's
   * picker marks its card from this and resolves a return to Auto — the
   * resolved URL alone cannot say whether Auto or an explicit style that
   * happens to share the URL was authored. */
  basemapKey: BasemapKey | null;
  /** The map's custom basemap style; null = none. When set,
   * basemapUrl is its URL in both themes, the attribution is its saved
   * snapshot, and the reader's picker marks no built-in card — a reader
   * who switches to one has no way back within the load, decided with
   * eyes open. */
  customBasemap: CustomBasemap | null;
  /** Whether this deployment pins Auto in both themes. An explicit pick of
   * a reader still applies. */
  basemapPinned: boolean;
  /** The style's kind: group toggles act on vector only. */
  basemapKind: BasemapKind;
  /** The style's credit lines — the footer renders these. */
  basemapAttribution: AttributionLine[];
  /** Hidden basemap content groups; null = all visible. */
  basemapLayers: BasemapLayers | null;
  /** The map's info box; null = no box. */
  note: MapNote | null;
  /** Where the legend sits; null = bottom-left. */
  legendCorner: Corner | null;
  /** The manual legend arrangement: layer ids in legend
   * order, top first; null = automatic (follow the layer order). */
  legendOrder: string[] | null;
  /** The docked playback timeline; null = none. */
  timeline: PublishedTimeline | null;
  layers: PublishedLayer[];
  /** Visible widgets — the reader's live dashboard. Empty when
   * the map's toggle is off or no widget resolves. */
  widgets: MapWidget[];
  /** Which optional reader controls this publication exposes.
   * A publication that never stated a set reports every control on. */
  viewerControls: ViewerControls;
}

/** Resolve the current token and assemble only a stable published snapshot. */
export async function getPublishedView(token: string, now: number, signal?: AbortSignal): Promise<PublishedView | null> {
  return viewIn(await getPublishedAnswer(token, now, null, signal));
}

/** The same with the tag it may be kept under, and without the view for a
 * reader who already holds it. */
export function getPublishedAnswer(token: string, now: number, holds: Holds, signal?: AbortSignal): Promise<PublishedAnswer | null> {
  return resolvePublishedAnswer(token, now, ({ scope, ...stored }, says, signal) =>
    assembleView({ scope, token, tileAccess: (layerId) => publishedTileAccess(token, layerId) }, stored, says, signal), holds, signal);
}

/** Who a view is assembled for. */
export interface ViewReader {
  /** Whose reach the map is drawn in. */
  scope: DatasetScope;
  /** The publication whose addresses the view names, or null for a signed-in
   * person, who fetches tiles and styles at the app's own. */
  token: string | null;
  tileAccess: (layerId: string) => TileAccess;
  /** Told what refused a layer. */
  refused?: (layerId: string, error: unknown) => void;
}

/** A map as stored, with its publication's settings. */
export interface StoredPublication {
  map: MapRecord;
  layers: Layer[];
  publishedTheme: PublishedTheme | null;
  viewerControls: ViewerControls | null;
}

/** The view of a map as stored: the one assembly behind a published page and
 * behind the look at it before it is public (map-preview.ts). */
export async function assembleView(
  { scope, token, tileAccess, refused }: ViewReader,
  { map, layers, publishedTheme, viewerControls }: StoredPublication,
  says: (outcome: Outcome) => void,
  signal?: AbortSignal,
): Promise<PublishedView> {
  // Published renders carry the effective published field set, not the
  // full row — the same context every published lane supplies.
  const published = {
    timeline: map.timeline,
    widgets: map.widgets,
    widgetsPublished: map.widgetsPublished,
  };
  // Every label carries the fallbacks of the basemap the map has saved,
  // as every other answer does; the page paints by the basemap it draws.
  const labelTone = fallbackLabelTone(map);
  // All that no data decides is taken now, in the moment the state's tag was
  // made. Read at the end, it could be another's: an administrator's setting,
  // changed and changed back, moves neither the map nor its tag.
  const { widgets, viewerControls: controls, ...frame } = publishedFrame(map, layers, publishedTheme, viewerControls, token);
  const turns = newTurns();
  let pressed = false, unfinished = false, moves = false;
  // A hidden layer contributes no feature data to the published payload:
  // the viewer offers readers no way to see it, so its rows have no
  // reader. Widgets bound to it still ship and compute — hide the
  // geometry, keep the numbers.
  const rendered = await Promise.all(
    layers
      .filter((l) => l.visible)
      .map(async (l): Promise<PublishedLayer> => {
        let steady = false;
        // Once, before anything runs: a layer that is hidden or deleted while
        // the others are waited for fails in its own place. The readers then
        // find that the map has changed, and are answered from what it is now.
        const access = tileAccess(l.id);
        const drawn = await pressedQuery(turns, () => renderLayer(scope, l, signal, {
          published,
          tileAccess: access,
          refused: (error) => refused?.(l.id, error),
          drawn: async (conn) => { steady = await settledLayers(conn, [l]); },
        }), (answer) => answer.error?.code, signal);
        const render = publishedRender(drawn.answer, token, l.id);
        // An evaluation can still be refused once its answer is complete, and
        // tiles being prepared are there the next time.
        if (!render.ok || render.tiles?.state === "building") unfinished = true;
        else if (!steady) moves = true;
        if (drawn.pressed) pressed = true;
        // The render says whether it shipped without the live filters (it
        // may have fallen back to SQL); when it did, the viewer gets their
        // settled ranges to enforce.
        const dockedField =
          map.timeline?.layerId === l.id ? map.timeline.field : null;
        const live = render.liveFiltered
          ? liveFilters(l.viz, l.filters, dockedField).map(liveDim)
          : [];
        // The response never names a field the wire lacks: explicit
        // interaction lists are filtered through the effective set the
        // render carried. Automatic (null) stays automatic — the canvas
        // resolves it over what ships. An errored render carried no set
        // at all, so an explicit list ships empty: there is nothing its
        // names could describe.
        const shipped = (list: string[] | null) =>
          list === null
            ? null
            : list.filter((f) => render.publishedFields?.includes(f) ?? false);
        // Origin/destination mappings are consumed server-side — the
        // published line geometry already embodies them. Their column
        // names stay off the anonymous wire; the
        // viewer draws from the geometry and never reads endpoints.
        const publishedViz = isOdViz(l.viz)
          ? { ...l.viz, origin: null, dest: null }
          : l.viz;
        const style = publishedStyle(withLabelFallbacks(l.style, labelTone), l.viz);
        return {
          id: l.id,
          name: l.name,
          style,
          visible: l.visible,
          tooltip: shipped(l.tooltip),
          popup: shipped(l.popup),
          inLegend: l.inLegend,
          viz: publishedViz,
          legendTitle: l.legendTitle,
          ...publishedLegendText(l, { style, viz: publishedViz, geometryType: render.geometryType }),
          render,
          liveFilters: live,
        };
      }),
  );

  const { answer: timeline } = await pressedQuery(turns, () => publishedTimeline(scope, map.timeline, layers, signal), () => undefined, signal);
  // A timeline that should be there and is not may have failed. Settled is
  // what has every layer drawn, by a query that answers the same while its
  // data is the same.
  if (timeline === null && dockedWindow(map.timeline, layers) !== null) unfinished = true;
  if (pressed) says("pressed");
  else if (!moves) says(unfinished ? "unfinished" : "settled");
  return { ...frame, timeline, layers: rendered, widgets, viewerControls: controls };
}

/**
 * Resolve the map's docked timeline for the viewer. A dock that no longer
 * resolves — the layer, the filter, or the field's temporal kind drifted
 * since docking — degrades to no timeline, never to an error: the published
 * page must keep rendering.
 */
async function publishedTimeline(
  scope: DatasetScope,
  timeline: MapTimeline | null,
  layers: Layer[],
  signal?: AbortSignal,
): Promise<PublishedTimeline | null> {
  // A hidden layer's extent and bins are its data's shape, so the dock
  // degrades away with it.
  const docked = dockedWindow(timeline, layers);
  if (!timeline || !docked) return null;
  const { layer, filter } = docked;
  try {
    const stats = await layerFieldStats(scope, layer, timeline.field, signal);
    if (stats.kind !== "time" || stats.min == null || stats.max == null) {
      return null;
    }
    return {
      layerId: timeline.layerId,
      field: timeline.field,
      speed: timeline.speed,
      window: { min: filter.min, max: filter.max },
      extent: { min: stats.min, max: stats.max },
      wholeDays: stats.wholeDays,
      bins: stats.bins,
    };
  } catch (error) {
    // The bound's outcomes are the request's, not a drift to degrade away;
    // a timeline has no errored state of its own to show them in.
    if (isBoundedOutcome(error)) throw error;
    return null; // a broken layer query already shows as an errored layer
  }
}

/** The published wire carries only documented prose: an errored envelope crossing the published boundary
 * keeps its code but has its message replaced by the catalogue sentence.
 * The builder keeps the raw text — the author's diagnostic for their own
 * SQL, on the authenticated-equivalent surface. */
export function sanitizePublishedRender(
  render: LayerRenderData,
): LayerRenderData {
  if (render.ok || !render.error) return render;
  return {
    ...render,
    error: {
      code: render.error.code,
      message: publishedMessage(render.error.code),
    },
  };
}

/** A published page fetches tiles under its token, not the builder path:
 * rewrite a tiled render's URL template, keeping the cache-busting
 * version. */
function publishedRender(
  render: LayerRenderData,
  token: string | null,
  layerId: string,
): LayerRenderData {
  render = sanitizePublishedRender(render);
  if (token === null || !render.ok || !render.tiles?.url) return render;
  const version = render.tiles.url.split("?")[1];
  return {
    ...render,
    tiles: {
      ...render.tiles,
      url: `/api/published/${token}/tiles/${layerId}/{z}/{x}/{y}${
        version ? `?${version}` : ""
      }`,
    },
  };
}
