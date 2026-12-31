import { AGG_ELEV, isAggregated, isOdViz, POINTS_VIZ, type LayerViz, type OdViz } from "../viz";
import { DEFAULT_SEQUENTIAL, sequentialColors } from "./palettes";
import type { FillPaint, LayerStyle, RgbaColor, SizeScale } from "./style";

/**
 * What of a layer's look the map draws. A style keeps the settings of every
 * map type, so that a change of type loses none, and most of them are not
 * drawn at any one time. The drawing and the legend both read what is drawn
 * from here, so the legend has no key for what is not on the map.
 */

/** A part of the marks that can follow a column. */
export type DrawnChannel = "fill" | "stroke" | "radius" | "width" | "height";

/** The parts that follow a column of the style, by map type. Cells take their
 * colors from what they count, clusters and a heatmap have the app's own. */
const FOLLOWING: Record<LayerViz["type"], readonly DrawnChannel[]> = {
  points: ["fill", "stroke", "radius", "width", "height"],
  icon: ["fill", "radius"],
  arc: ["stroke", "width"],
  line: ["stroke", "width"],
  hexbin: [], grid: [], heatmap: [], cluster: [],
};

/** Whether a map type lets a part of its marks follow the column that the
 * style has for it. Whether the part shows at all is `drawnChannels`. */
export const followsColumn = (viz: LayerViz, channel: DrawnChannel): boolean => FOLLOWING[viz.type].includes(channel);

/**
 * The height a layer's shapes rise to: hex bins and grid cells by their own
 * setting (its settled domain on [0, height] meters), shapes by the style's.
 * Null is flat.
 */
export function raisedBy(style: LayerStyle, viz: LayerViz = POINTS_VIZ): SizeScale | null {
  if (isAggregated(viz)) {
    const { elevation } = viz;
    return elevation ? { attribute: AGG_ELEV, domain: elevation.domain ?? [0, 1], range: [0, elevation.height] } : null;
  }
  return viz.type === "points" ? (style.heightBy ?? null) : null;
}

/** The parts of the marks that show. Without the kind of geometry, which the
 * layer's data tells, every part that some kind would show. */
export function drawnChannels(style: LayerStyle, viz: LayerViz = POINTS_VIZ, geometryType?: string | null): ReadonlySet<DrawnChannel> {
  if (viz.type === "heatmap") return new Set();
  // Clusters are painted also where the fill is off.
  if (viz.type === "cluster") return new Set(["fill", "radius"]);
  if (viz.type === "icon") return new Set(painted(style) ? ["fill", "radius"] : []);
  if (isOdViz(viz)) return new Set(style.strokeOpacity > 0 ? ["stroke", "width"] : []);
  const fill: DrawnChannel[] = painted(style) ? ["fill"] : [];
  const outline: DrawnChannel[] = outlined(style) ? ["stroke", "width"] : [];
  const raised = raisedBy(style, viz) !== null;
  // Cells are areas like any other.
  switch (isAggregated(viz) ? "POLYGON" : geometryType) {
    case "POINT": return new Set([...fill, ...outline, "radius"]);
    case "LINESTRING": return new Set(outline);
    // A raised shape has walls in the color of its fill, and no outline.
    case "POLYGON": return new Set(!raised ? [...fill, ...outline] : fill.length > 0 ? [...fill, "height"] : []);
    default: return new Set([...fill, ...outline, "radius", ...(raised ? ["height" as const] : [])]);
  }
}

/** A fill fainter than this is not seen on a map. */
const SEEN_FROM = 0.05;

/** Whether flat areas are read as their outlines alone: inside of them there
 * is nothing of the layer to see, no fill or one that is there and too faint.
 * What is drawn is not decided here. */
export function readAsOutlines(style: LayerStyle, viz: LayerViz = POINTS_VIZ): boolean {
  if (viz.type !== "points" && !isAggregated(viz)) return false;
  return fillStrength(style) < SEEN_FROM && raisedBy(style, viz) === null && outlined(style);
}

/** How strongly the inside of the marks is painted, from 0 to 1. */
const fillStrength = (style: LayerStyle) =>
  style.fillOpacity * (style.fill.type === "constant" ? style.fill.color.a : 1);

/** Whether the inside of the marks has a color at all. */
export const painted = (style: LayerStyle) => fillStrength(style) > 0;

/** Whether the fill is all there is to see of a map type's marks: without it
 * they are on the map, and nobody can tell. */
export const drawnByFillAlone = (viz: LayerViz): boolean => viz.type === "cluster" || viz.type === "icon";

/** Whether lines are given a width. Without one no line is drawn, not even the
 * thinnest. */
export const hasWidth = (style: LayerStyle) =>
  (style.strokeWidthBy ? style.strokeWidthBy.range[1] > 0 : style.strokeWidth > 0);

const outlined = (style: LayerStyle) => hasWidth(style) && style.strokeOpacity > 0;

/** The color rules of an arc or a line: the one it begins with, and the color
 * it blends to, where it has one. */
export function endColors(style: Pick<LayerStyle, "stroke" | "strokeBy">, viz: OdViz): { from: FillPaint; to: RgbaColor | null } {
  return { from: style.strokeBy ?? { type: "constant", color: style.stroke }, to: viz.targetColor ?? null };
}

/** The colors of clusters that follow a number, from the lowest up. A heatmap
 * is drawn in the same ones. */
export const CLUSTER_COLORS: readonly RgbaColor[] = sequentialColors(6, DEFAULT_SEQUENTIAL);

/** The lowest and the highest number among the clusters on the map: the ends
 * of their colors, which change with the zoom and the filters. */
export type ClusterEnds = readonly [low: number, high: number];

export function clusterEnds(values: Iterable<number | null>): ClusterEnds | null {
  let low = Infinity, high = -Infinity;
  for (const value of values) {
    if (value === null) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return low <= high ? [low, high] : null;
}

/** The colors that clusters between these ends have. All alike, they have the
 * last one. */
export function clusterColors(ends: ClusterEnds): readonly RgbaColor[] {
  return ends[0] === ends[1] ? CLUSTER_COLORS.slice(-1) : CLUSTER_COLORS;
}

/** The color of a cluster with a number, between the ends. One that has none
 * takes the last color. */
export function clusterColor(value: number | null, ends: ClusterEnds | null): RgbaColor {
  const colors = ends ? clusterColors(ends) : CLUSTER_COLORS;
  const last = colors.length - 1;
  if (value === null || !ends || last === 0) return colors[last];
  return colors[Math.min(last, Math.floor(((value - ends[0]) / (ends[1] - ends[0])) * colors.length))];
}
