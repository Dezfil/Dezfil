import type { Layer as DeckLayer } from "@deck.gl/core";
import type { MVTLayer } from "@deck.gl/geo-layers";

import {
  deckLayerProps,
  deckUpdateTriggers,
  extrusionProps,
  extrusionScale,
} from "@/lib/style/deck-style";
import type { LiveDim } from "@/lib/live-filters";
import type { HeldTypes } from "@/lib/nested-text";
import { featurePasses } from "@/lib/map-extent";
import { MAP_MAX_LATITUDE, MAP_MIN_LATITUDE } from "@/lib/map-runtime-limits";
import { drawnAsOutlines } from "@/lib/style/drawn";
import { paintedLabel } from "@/lib/style/label-paint";
import type { LabelTone } from "@/lib/style/label-recipe";
import type { LayerStyle } from "@/lib/style/style";
import type { LayerViz } from "@/lib/viz";
import { HOVER_WASH } from "./hover-wash";
import { readLabel } from "./label-marks";
import { PatientMVTLayer } from "./patient-tiles";
import { shapeLayer } from "./shape-layer";
import { mvtRenderSubLayers, type LiveWindowing } from "./text-sublayer";

/**
 * The parser and this checked-in worker are deliberately version-locked.
 * `tiled-layer.test.ts` compares the application asset byte-for-byte with
 * the installed package and checks this value against its package metadata.
 */
export const LOADERS_GL_MVT_VERSION = "4.5.4";
export const MVT_WORKER_URL =
  `/workers/loaders.gl-mvt-worker-${LOADERS_GL_MVT_VERSION}.js`;

/**
 * The ground a tiled layer covers: the whole map. A canvas lower than 512
 * pixels takes the map under zoom 0, where no archive has tiles. Told its
 * ground, the tile layer draws the archive's lowest tiles there, smaller;
 * without it, it draws nothing at all.
 */
const WHOLE_MAP = [-180, MAP_MIN_LATITUDE, 180, MAP_MAX_LATITUDE];

export interface TiledLayerDefinition extends HeldTypes {
  id: string;
  style: LayerStyle;
  viz?: LayerViz;
  tiles?: {
    url: string;
    minZoom?: number;
    maxZoom?: number;
    /** Every tile in view has drawn, or has failed for good. */
    onDrawn?: () => void;
    /** Every tile in view is on the map, and none has failed. */
    onShown?: () => void;
    /** Of the tiles in view one has failed for good. */
    onFailed?: () => void;
    /** The answer that named the tiles. With a new one, those that failed are
     * asked for again, also from the same address. */
    answer?: object;
    /** Only what lies in these ranges is drawn, chosen as each tile is
     * read and not on the graphics card: for the page that draws the
     * images, whose software drawing cannot be trusted with it. */
    dims?: LiveDim[];
  } | null;
}

export interface TiledLayerRuntime {
  interactive: boolean;
  markScale: number;
  windowing?: LiveWindowing | null;
  /** The label face once it has loaded; tiles draw no labels before it. */
  labelFont?: string | null;
  /** The tone of the basemap under the tiles, which a label's automatic
   * paint follows. */
  labelTone: LabelTone;
  /** Other tiles are on the map than before. */
  onTiles?: (layerId: string) => void;
}

type TileProps = { id: string; data: unknown };

/** The features of one tile that lie in every range. */
const within = (data: unknown, dims: LiveDim[]) =>
  Array.isArray(data) ? data.filter((feature) => featurePasses(feature, dims)) : data;

/**
 * Build the shared vector-tile layer used by every MapCanvas host. The MVT
 * loader stays on its worker-only road, but its worker URL is owned by the
 * application instead of loaders.gl's public-CDN fallback.
 */
export function createTiledLayer(
  layer: TiledLayerDefinition,
  { interactive, markScale, windowing = null, labelFont = null, labelTone, onTiles }: TiledLayerRuntime,
): DeckLayer {
  const tiles = layer.tiles;
  if (!tiles?.url) {
    throw new Error("A tiled layer requires a tile URL");
  }

  const suffix = windowing ? ":windowed" : "";
  // A tile's labels take the tiled layer's opacity as it is; the paint
  // keeps the label's own alpha.
  const own = readLabel(layer);
  const label = own && paintedLabel(own, labelTone);
  const tiledExtrusion = extrusionScale(layer.style, layer.viz);
  const dims = tiles.dims ?? [];
  const onLines = drawnAsOutlines(layer.style, layer.viz);
  const marks = (props: Record<string, unknown>) => shapeLayer({ ...props, onLines });
  // Tiled labels remain exempt from global thinning because each sublayer
  // only sees one tile.
  const perTile = label && labelFont ? mvtRenderSubLayers(label, marks, labelFont) : marks;

  return new PatientMVTLayer({
    id: `${layer.id}:mvt${suffix}`,
    data: tiles.url,
    minZoom: tiles.minZoom,
    maxZoom: tiles.maxZoom,
    extent: WHOLE_MAP,
    onViewportLoad: tiles.onDrawn,
    onWhole: tiles.onShown,
    onFailed: tiles.onFailed,
    answer: tiles.answer,
    ...(onTiles ? { onTiles: () => onTiles(layer.id) } : null),
    // MVTLayer's default loader is the worker-only MVTWorkerLoader. Keep
    // worker use explicit while replacing its default unpkg URL locally.
    loadOptions: {
      core: { worker: true },
      mvt: { workerUrl: MVT_WORKER_URL },
    },
    // Parsed (non-binary) mode: picked objects are plain GeoJSON features,
    // so tooltips and data-driven fills match the inline road.
    binary: false,
    pickable: interactive,
    ...HOVER_WASH,
    ...deckLayerProps(layer.style, markScale),
    ...(tiledExtrusion ? extrusionProps(tiledExtrusion) : null),
    // TileLayer forwards windowing into its GeoJsonLayer sublayers; the
    // optional label TextLayer composes the same props in text-sublayer.
    ...(windowing?.props ?? {}),
    updateTriggers: {
      ...deckUpdateTriggers(layer.style),
      ...(tiledExtrusion ? { getElevation: [tiledExtrusion] } : null),
      ...(windowing ? { getFilterValue: windowing.trigger } : null),
      // Tiles already drawn take their labels once the face arrives,
      // repaint them when the tone under them changes, and answer on their
      // lines from the moment their areas go.
      renderSubLayers: [onLines, ...(label ? [labelFont, labelTone] : [])],
    },
    ...(dims.length > 0
      ? { renderSubLayers: (props: TileProps) => perTile({ ...props, data: within(props.data, dims) }) }
      : (label && labelFont) || onLines ? { renderSubLayers: perTile } : null),
  } as ConstructorParameters<typeof MVTLayer>[0]) as unknown as DeckLayer;
}
