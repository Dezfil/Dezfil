import { dimFeatureValue, dimRanges, type LiveDim } from "@/lib/live-filters";
import {
  deckLayerProps,
  extrusionScale,
  odLayerProps,
  sizeAccessor,
  type DeckColor,
  type GeoJsonFeature,
} from "@/lib/style/deck-style";
import type { LabelTone } from "@/lib/style/label-recipe";
import { iconSource } from "./icon-source";
import type { ClickedPlace, DrawnTile } from "./clicked-place";
import type { RenderedLayer } from "./MapCanvas";
import { strokesInTiles, strokesOf, type Ground } from "./tile-parts";

/**
 * What marks the place an open pop-up describes: a dark line with a light
 * edge around it. Decided here from the place and its layer as it is drawn
 * now, so the mark fits the size of the day; `mark-layers.ts` draws it.
 */

/** The dark line, and the light one under it that shows at both its sides. */
export const DARK_PX = 2.25;
export const LIGHT_PX = 5.5;

export interface PlaceMark {
  /** Around areas. */
  edges: Ground[][];
  /** Around points and icons, by the middle and the radius of the ring. */
  rings: { at: Ground; radius: number }[];
  /** On both sides of lines, by the line and its width. */
  lines: { path: Ground[]; width: number }[];
  /** Icons and the lines between two places are as large on a tilted map as
   * on a flat one, and their rings and edges with them. */
  upright: boolean;
  /** Arcs between two places, which are drawn once more between their edges. */
  arcs: { source: Ground; target: Ground; width: number; height: number; sourceColor: DeckColor; targetColor: DeckColor }[];
}

const NOTHING: PlaceMark = { edges: [], rings: [], upright: false, lines: [], arcs: [] };

/** A style channel's value for one feature. */
function valueFor<T>(channel: T | ((feature: GeoJsonFeature) => T), feature: GeoJsonFeature): T {
  return typeof channel === "function" ? (channel as (feature: GeoJsonFeature) => T)(feature) : channel;
}

/** What a see-through arc lies on: about the color of the basemap. */
const UNDER: Record<LabelTone, number> = { light: 244, dark: 20 };

/** An arc's color as it looks on the map, made solid, so that the dark of
 * the mark under it does not come through. */
function solid([r, g, b, a]: DeckColor, opacity: number, tone: LabelTone): DeckColor {
  const share = (a / 255) * Math.min(1, Math.max(0, opacity));
  const over = (channel: number) => Math.round(channel * share + UNDER[tone] * (1 - share));
  return [over(r), over(g), over(b), 255];
}

/** The mark around a place as its layer is drawn now. `alone` is false for a
 * point that a cluster has taken in; `tiles` are its layer's on the map. */
export function placeMark(
  place: ClickedPlace,
  layer: RenderedLayer,
  { markScale, tone, alone, tiles }: { markScale: number; tone: LabelTone; alone: boolean; tiles: readonly DrawnTile[] },
): PlaceMark {
  const { style, viz } = layer;
  const feature = { properties: place.properties };
  const strokes = place.tile
    ? strokesInTiles(place.tile.number === null ? [place.tile.clicked] : numbered(place.tile.number, tiles))
    : place.shape ? strokesOf(place.shape) : null;
  if (!strokes) return NOTHING;
  const ring = (outer: number) => strokes.points.map((at) => ({ at, radius: outer + (LIGHT_PX / 2) * markScale }));

  if (viz?.type === "cluster") {
    if (!alone) return NOTHING;
    return { ...NOTHING, rings: ring(Math.max(style.pointRadius, 4 * markScale) + 0.75 * markScale) };
  }
  if (viz?.type === "icon") {
    const { width, height } = iconSource(viz.glyph, viz.customSvg ?? null);
    const size = Math.max(4 * markScale, 2 * (style.pointRadiusBy ? sizeAccessor(style.pointRadiusBy, "sqrt")(feature) : style.pointRadius));
    // Around the corners of its box.
    return { ...NOTHING, upright: true, rings: ring((size * Math.hypot(1, width / height)) / 2) };
  }
  if (viz?.type === "arc" || viz?.type === "line") {
    const props = odLayerProps(style, viz, markScale);
    const width = Math.max(valueFor(props.getWidth, feature), props.widthMinPixels);
    const between = strokes.lines.filter((path) => path.length > 1).map((path): [Ground, Ground] => [path[0], path[path.length - 1]]);
    // One that does not rise is a straight line on the ground.
    if (props.getHeight === 0) return { ...NOTHING, upright: true, lines: between.map((path) => ({ path, width })) };
    const [sourceColor, targetColor] = [props.getSourceColor, props.getTargetColor].map((color) => solid(valueFor(color, feature), style.opacity, tone));
    return {
      ...NOTHING,
      arcs: between.map(([source, target]) => ({ source, target, width, height: props.getHeight, sourceColor, targetColor })),
    };
  }
  const props = deckLayerProps(style, markScale);
  const strokeWidth = Math.max(valueFor(props.getLineWidth, feature), props.lineWidthMinPixels);
  const raised = extrusionScale(style, viz);
  const top = raised ? sizeAccessor(raised, "linear")(feature) : 0;
  return {
    ...NOTHING,
    edges: top === 0 ? strokes.edges : strokes.edges.map((edge) => edge.map(([lng, lat, height = 0]) => [lng, lat, height + top])),
    // A point's own outline lies half outside its radius.
    rings: ring(Math.max(valueFor(props.getPointRadius, feature), props.pointRadiusMinPixels) + strokeWidth / 2),
    lines: strokes.lines.map((path) => ({ path, width: strokeWidth })),
  };
}

/** Every part of the place in the tiles that are on the map. */
function numbered(number: string | number, tiles: readonly DrawnTile[]) {
  return tiles.flatMap(({ index: { x, y, z }, content }) =>
    (Array.isArray(content) ? content : [])
      .filter((feature: { id?: unknown }) => feature.id === number)
      .map((feature: { geometry: ClickedPlace["shape"] }) => ({ x, y, z, shape: feature.geometry! })));
}

/** Whether the ranges in force leave the place on the map, compared as the
 * graphics card does it: in single precision, both ends included. */
export function staysInRange(place: ClickedPlace, dims: LiveDim[] | undefined, ranges: [number, number][] | undefined): boolean {
  if (!dims?.length) return true;
  const now = dimRanges(ranges ?? dims.map((dim) => dim.range));
  return dims.slice(0, now.length).every((dim, i) => {
    const value = Math.fround(dimFeatureValue(dim, place.properties[dim.field]));
    return value >= Math.fround(now[i][0]) && value <= Math.fround(now[i][1]);
  });
}
