import { ScatterplotLayer } from "@deck.gl/layers";
import { buildClusterIndex, clusterBubbles, type ClusterBubble, type ClusterIndex } from "@/lib/cluster";
import { dimRanges, dimValues, type LiveDim } from "@/lib/live-filters";
import { layerOpacity } from "@/lib/style/deck-style";
import { clusterColor, clusterEnds, painted, type ClusterEnds } from "@/lib/style/drawn";
import { representativeColor, type LayerStyle, type RgbaColor } from "@/lib/style/style";
import type { ClusterViz } from "@/lib/viz";
import type { LabelTone } from "@/lib/style/label-recipe";
import { HOVER_WASH } from "./hover-wash";
import { iconPoints } from "./icon-points";
import { clusterCountSublayer } from "./text-sublayer";

/** One layer's index of points, kept until its data, its reach, what it
 * counts or its live filters change. */
export interface ClusterBase {
  key: unknown;
  shape: string;
  index: ClusterIndex;
}

export interface ClusterSurface {
  /** The logical whole zoom: bubbles form anew for each one. */
  zoom: number;
  dims: LiveDim[] | null;
  ranges: [number, number][] | null;
  /** Changes with the live filters' columns. */
  trigger: string;
  markScale: number;
  interactive: boolean;
  tone: LabelTone;
  /** The face of the counts, once it may draw. */
  countFont: string | null;
}

/**
 * Count-labeled bubbles from client-side clustering, out of the canvas under
 * the decomposition rule. Live filters apply before the index builds, so
 * counts stay truthful; the GPU filter extension deliberately stays off this
 * layer. A bubble's size says its count (sqrt scale); its color is the
 * style's one color, or a step of the ramp between the lowest and the highest
 * number among the bubbles, which the legend beside the map is told. A layer
 * whose fill is off has whole bubbles: they have no outline to be seen by, and
 * the panel of clusters has no fill to turn on.
 */
export function clusterMarks(
  layer: { id: string; geojson: unknown; style: LayerStyle; viz: ClusterViz },
  kept: ClusterBase | undefined,
  surface: ClusterSurface,
): { base: ClusterBase; layers: unknown[]; ends: ClusterEnds | null } {
  const { id, geojson, style, viz } = layer;
  const { zoom, dims, ranges, markScale, tone, countFont } = surface;
  const aggregate = viz.color === "fixed" ? null : viz.color;
  const rangesKey = ranges ? JSON.stringify(ranges) : "";
  const aggregateKey = aggregate ? JSON.stringify(aggregate) : "";
  const shape = `${viz.radiusPx}|${aggregateKey}|${surface.trigger}|${rangesKey}`;
  const filtered = () => {
    const points = iconPoints(geojson);
    if (!dims || !ranges) return points;
    const padded = dimRanges(ranges);
    return points.filter((point) => dimValues(dims, point.properties).every((v, i) => v >= padded[i][0] && v <= padded[i][1]));
  };
  const base: ClusterBase = kept && kept.key === geojson && kept.shape === shape
    ? kept
    : { key: geojson, shape, index: buildClusterIndex(filtered(), viz.radiusPx, aggregate) };

  const bubbles = clusterBubbles(base.index, zoom, aggregate);
  const most = Math.max(1, ...bubbles.map((bubble) => bubble.count));
  const ends = aggregate ? clusterEnds(bubbles.map((bubble) => bubble.value)) : null;
  const seenThrough = (alpha: number) => (painted(style) ? Math.min(1, Math.max(0, alpha * style.fillOpacity)) : 1);
  const own = representativeColor(style);
  const fixed: RgbaColor = { ...own, a: seenThrough(own.a) };
  const colorOf = (bubble: ClusterBubble): RgbaColor => (aggregate ? { ...clusterColor(bubble.value, ends), a: seenThrough(1) } : fixed);
  const colored = [aggregateKey, style.fill, style.fillOpacity, rangesKey, zoom];
  const opacity = layerOpacity(style.opacity);

  const marks = new ScatterplotLayer({
    id: `${id}:cluster`,
    data: bubbles,
    pickable: surface.interactive,
    ...HOVER_WASH,
    getPosition: (bubble: ClusterBubble) => bubble.position,
    getRadius: (bubble: ClusterBubble) =>
      bubble.clusterId === null
        ? Math.max(style.pointRadius, 4 * markScale)
        : (8 + 20 * Math.sqrt(bubble.count / most)) * markScale,
    radiusUnits: "pixels",
    stroked: true,
    getLineColor: [255, 255, 255, 230],
    getLineWidth: 1.5 * markScale,
    lineWidthUnits: "pixels",
    getFillColor: (bubble: ClusterBubble) => {
      const { r, g, b, a } = colorOf(bubble);
      return [r, g, b, Math.round(a * 255)];
    },
    opacity,
    updateTriggers: {
      getFillColor: colored,
      getRadius: [most, style.pointRadius, zoom],
    },
  } as unknown as ConstructorParameters<typeof ScatterplotLayer>[0]);
  const counts = viz.showCounts && countFont
    ? [clusterCountSublayer(`${id}:cluster-counts`, bubbles, { markScale, opacity, tone, fontFamily: countFont, colorOf, triggers: { text: [zoom, rangesKey], ink: [...colored, tone] } })]
    : [];
  return { base, layers: [marks, ...counts], ends };
}
