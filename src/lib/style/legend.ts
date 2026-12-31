import type { LayerStyle, RgbaColor, FillPaint, SizeScale } from "./style";
import { isAggregated, isOdViz, type LayerViz } from "../viz";
import { classLabels } from "./class-labels";
import { cellCounts, wordsTogether } from "./field-name";
import { cellHeightKey, CLUSTER_COUNT_KEY, DESTINATION_KEY, HEATMAP_KEY, ORIGIN_KEY, paintKeys, sizeKey } from "./legend-keys";

export interface LegendEntry {
  /** What the line stands for: a label somebody typed belongs to it. */
  key: string;
  label: string;
  color: RgbaColor;
}

/** The gradient block a continuous fill shows: the ramp bar
 * with its effective-domain end labels, and the center value when the ramp
 * diverges around one. */
export interface LegendRamp {
  /** Ramp stops low→high, reversal already applied. */
  colors: RgbaColor[];
  /** Stop positions 0–1 when not evenly spaced (custom palettes). */
  positions?: number[];
  /** Formatted effective-domain ends (low, high). */
  labels: [string, string];
  /** Formatted center value when a diverging split is set. */
  center?: string;
}

/** One data-driven color channel: the fill, or the outline. */
export interface LegendChannel {
  channel: "fill" | "stroke";
  /** What drives the channel, by its own name: a name typed in the legend is
   * kept or dropped by it. */
  attribute: string;
  /** The same as words, which is what the legend shows. */
  words: string;
  kind: "quantile" | "categorical" | "continuous";
  /** Discrete rows; empty for a continuous channel (see `ramp`). */
  entries: LegendEntry[];
  /** The gradient, present exactly when kind is "continuous". */
  ramp?: LegendRamp;
}

/** One data-driven size channel: point radius, line width, or
 * extrusion height. */
export interface SizeChannel {
  /** What the line stands for, as for an entry. */
  key: string;
  channel: "radius" | "width" | "height";
  attribute: string;
  words: string;
  /** Formatted domain ends (low, high) — the automatic label text. */
  labels: [string, string];
  /** Output pixel range, for drawing the size glyphs. */
  range: [number, number];
}

/** Everything a layer's legend shows; channels in a stable order. */
export interface Legend {
  paints: LegendChannel[];
  sizes: SizeChannel[];
}

/** A channel before the whole legend is known, which its words depend on. */
type Unworded<Channel> = Omit<Channel, "words">;

/** Class boundaries display exactly: the class-label module's formatter,
 * re-exported so boundary consumers keep one import site. */
export { formatBreak } from "./class-labels";

/** Compact number formatting — map labels, cell tooltips, and size
 * legends, where approximate-but-tidy beats exact. Micro magnitudes switch
 * to exponent form instead of a wall of leading zeros. */
export function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const abs = Math.abs(n);
  if (abs > 0 && abs < 1e-4) {
    return n.toExponential(2).replace(/\.?0+e/, "e");
  }
  if (abs >= 1000 || (abs < 0.01 && abs > 0)) {
    return n.toLocaleString("en-US", { maximumSignificantDigits: 3 });
  }
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function paintChannel(
  channel: "fill" | "stroke",
  paint: FillPaint,
  viz?: LayerViz,
): Unworded<LegendChannel> | null {
  if (paint.type === "constant") return null;
  const keys = paintKeys(channel, paint, viz);

  if (paint.type === "categorical") {
    const entries = [...paint.map, { value: "other", color: paint.other }]
      .map((e, i) => ({ key: keys[i], label: e.value, color: e.color }));
    return { channel, attribute: paint.attribute, kind: "categorical", entries };
  }

  if (paint.type === "continuous") {
    const [lo, hi] = paint.clamp ?? paint.domain;
    // Clamped ends read as open intervals — values beyond them still draw.
    const clampedLo = paint.clamp !== undefined && paint.clamp[0] > paint.domain[0];
    const clampedHi = paint.clamp !== undefined && paint.clamp[1] < paint.domain[1];
    return {
      channel,
      attribute: paint.attribute,
      kind: "continuous",
      entries: [],
      ramp: {
        colors: paint.stops,
        ...(paint.positions ? { positions: paint.positions } : {}),
        labels: [
          `${clampedLo ? "≤ " : ""}${formatCompact(lo)}`,
          `${clampedHi ? "≥ " : ""}${formatCompact(hi)}`,
        ],
        ...(paint.center !== undefined
          ? { center: formatCompact(paint.center) }
          : {}),
      },
    };
  }

  // quantile: colors.length classes, breaks between them, each read as
  // what it holds
  const labels = classLabels(paint);
  const entries: LegendEntry[] = paint.colors.map((color, i) => ({
    key: keys[i],
    label: labels[i].text,
    color,
  }));
  return { channel, attribute: paint.attribute, kind: "quantile", entries };
}

function sizeChannel(
  channel: "radius" | "width" | "height",
  scale: SizeScale,
): Unworded<SizeChannel> {
  return {
    key: sizeKey(channel, scale.attribute),
    channel,
    attribute: scale.attribute,
    labels: [formatCompact(scale.domain[0]), formatCompact(scale.domain[1])],
    range: scale.range,
  };
}

/**
 * The extrusion's legend row: cells rise by the viz elevation, simple
 * polygons by the style's height channel. Shown only when height encodes
 * something color does not — same source, one explanation.
 */
function heightChannel(style: LayerStyle, viz?: LayerViz): Unworded<SizeChannel> | null {
  if (viz && (viz.type === "hexbin" || viz.type === "grid")) {
    const elevation = viz.elevation;
    if (!elevation) return null;
    if (
      JSON.stringify(elevation.aggregate) === JSON.stringify(viz.aggregate)
    ) {
      return null;
    }
    const attribute =
      elevation.aggregate.fn === "count"
        ? "count"
        : `${elevation.aggregate.fn} ${elevation.aggregate.attribute}`;
    return {
      key: cellHeightKey(elevation.aggregate),
      channel: "height",
      attribute,
      labels: elevation.domain
        ? [
            formatCompact(elevation.domain[0]),
            formatCompact(elevation.domain[1]),
          ]
        : ["low", "high"],
      range: [0, elevation.height],
    };
  }
  if (viz && viz.type !== "points") return null;
  const heightBy = style.heightBy;
  if (!heightBy) return null;
  const fill = style.fill;
  if (fill.type !== "constant" && fill.attribute === heightBy.attribute) {
    return null;
  }
  return sizeChannel("height", heightBy);
}

/** The class entries one paint produces — the builder's channel previews. */
export function paintLegend(paint: FillPaint): Unworded<LegendChannel> | null {
  return paintChannel("fill", paint);
}

/** The source and target block an O→D gradient shows: two color
 * rows a reader can decode, riding the stroke channel's override slots. */
function odChannel(style: LayerStyle, viz: LayerViz): Unworded<LegendChannel> | null {
  if (!isOdViz(viz) || !viz.targetColor) return null;
  return {
    channel: "stroke",
    attribute: "Origin to destination",
    kind: "categorical",
    entries: [
      { key: ORIGIN_KEY, label: "origin", color: style.stroke },
      { key: DESTINATION_KEY, label: "destination", color: viz.targetColor },
    ],
  };
}

/**
 * Derive a legend from a style: every data-driven channel contributes a
 * block — fill and outline their classes, sizes a min→max row, and an O→D
 * gradient its source→target rows. Shared by builder and viewer so they
 * never disagree. Returns null when nothing is data-driven (an all-constant
 * style shows no legend).
 */
export function legendFor(style: LayerStyle, viz?: LayerViz): Legend | null {
  // Cluster bubbles encode count as size: the legend is that size
  // encoding; the layer's paint channels do not render.
  if (viz?.type === "cluster") {
    return {
      paints: [],
      sizes: [
        {
          key: CLUSTER_COUNT_KEY,
          channel: "radius",
          attribute: "Point count",
          words: "Point count",
          labels: ["fewer", "more"],
          range: [8, 28],
        },
      ],
    };
  }
  const od = viz && isOdViz(viz);
  const paints = [
    od ? null : paintChannel("fill", style.fill, viz),
    viz ? odChannel(style, viz) : null,
    style.strokeBy ? paintChannel("stroke", style.strokeBy, viz) : null,
  ].filter((p) => p !== null);
  const sizes = [
    style.pointRadiusBy ? sizeChannel("radius", style.pointRadiusBy) : null,
    style.strokeWidthBy ? sizeChannel("width", style.strokeWidthBy) : null,
    heightChannel(style, viz),
  ].filter((s) => s !== null);
  if (paints.length === 0 && sizes.length === 0) return null;
  // Cells rise by an aggregate of their own, whatever their colour shows.
  const height = viz && isAggregated(viz) ? viz.elevation?.aggregate : undefined;
  const words = wordsTogether([...paints, ...sizes].map(({ channel, attribute }) => ({
    name: attribute,
    counts: channel === "height" ? height : cellCounts(viz, attribute),
  })));
  const worded = <Channel extends { attribute: string }>(channel: Channel) => ({ ...channel, words: words(channel.attribute) });
  return { paints: paints.map(worded), sizes: sizes.map(worded) };
}

/**
 * The one colour an all-constant layer draws: the stroke where the
 * geometry is stroked — line features, O→D paths — and the fill
 * elsewhere. Null when the style has data-driven channels (the legend
 * shows those instead) or the visualization owns its own presentation
 * (heatmap density, cluster counts).
 */
export function constantSwatch(
  style: LayerStyle,
  viz?: LayerViz,
  geometryType?: string | null,
): RgbaColor | null {
  if (viz?.type === "heatmap" || viz?.type === "cluster") return null;
  if (legendFor(style, viz) !== null) return null;
  const stroked =
    (viz ? isOdViz(viz) : false) || geometryType === "LINESTRING";
  if (stroked) return style.stroke;
  return style.fill.type === "constant" ? style.fill.color : style.stroke;
}

/** The keys of the lines a layer's legend shows and somebody can name. */
export function legendLineKeys(style: LayerStyle, viz?: LayerViz): string[] {
  if (viz?.type === "heatmap") return [HEATMAP_KEY];
  const legend = legendFor(style, viz);
  return legend ? [...legend.paints.flatMap((paint) => paint.entries), ...legend.sizes].map((line) => line.key) : [];
}
