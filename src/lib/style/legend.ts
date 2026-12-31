import { readsIntervals } from "../interval-text";
import { representativeColor, type LayerStyle, type RgbaColor, type FillPaint, type SizeScale } from "./style";
import { AGG_VALUE, isAggregated, isOdViz, type ClusterViz, type LayerViz, type LegendChannelKey } from "../viz";
import { classLabels } from "./class-labels";
import { CLUSTER_COLORS, clusterColors, drawnChannels, endColors, raisedBy, type ClusterEnds, type DrawnChannel } from "./drawn";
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
  /** The colors are drawn as steps of equal width, none between two. */
  stepped?: true;
}

/** One data-driven color channel: the fill, the outline or the stroke, or the
 * colors of clusters, which are the app's own and no setting of the fill. */
export interface LegendChannel {
  channel: "fill" | "stroke" | "color";
  /** What the block is called: the word the style panel has for the part. */
  heading: string;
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
  heading: string;
  attribute: string;
  words: string;
  /** The color of the marks whose size it is, where all have one. */
  color?: RgbaColor;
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

/** What only the map and the layer's data know of how a layer is drawn.
 * Without it the legend has a line for all that may be drawn. */
export interface Seen {
  geometryType?: string | null;
  /** The numbers between which the clusters on the map take their colors. */
  ends?: ClusterEnds | null;
  /** The columns that hold time differences. Their classes are kept in the
   * engine's text, "01:30:00", and shown as "1 hour 30 minutes". */
  intervals?: readonly string[];
}

/** A channel before the whole legend is known, which its words and its
 * heading depend on. */
type Unworded<Channel> = Omit<Channel, "words" | "heading">;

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
  intervals?: readonly string[],
): Unworded<LegendChannel> | null {
  if (paint.type === "constant") return null;
  const keys = paintKeys(channel, paint, viz);

  if (paint.type === "categorical") {
    const said = intervals?.includes(paint.attribute) ? readsIntervals : String;
    const entries = [...paint.map.map((e) => ({ label: said(e.value), color: e.color })), { label: "other", color: paint.other }]
      .map((e, i) => ({ key: keys[i], ...e }));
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

/** The height's row: cells rise by the viz elevation, shapes by the style's
 * height channel. It shows whenever something is raised, also by the column
 * that colors it: a height is seen on the map and wants its key. */
function heightChannel(style: LayerStyle, viz?: LayerViz): Unworded<SizeChannel> | null {
  const raised = raisedBy(style, viz);
  if (!raised) return null;
  const elevation = viz && isAggregated(viz) ? viz.elevation : undefined;
  if (!elevation) return sizeChannel("height", raised);
  const { aggregate, domain } = elevation;
  return {
    key: cellHeightKey(aggregate),
    channel: "height",
    attribute: aggregate.fn === "count" ? "count" : `${aggregate.fn} ${aggregate.attribute}`,
    labels: domain ? [formatCompact(domain[0]), formatCompact(domain[1])] : ["low", "high"],
    range: [0, elevation.height],
  };
}

/** The class entries one paint produces — the builder's channel previews. */
export function paintLegend(paint: FillPaint, intervals?: readonly string[]): Unworded<LegendChannel> | null {
  return paintChannel("fill", paint, undefined, intervals);
}

/** An arc or a line has one color rule: its class colors or its one color,
 * and the color it blends toward where it has one. */
function endsChannel(style: LayerStyle, viz: LayerViz, intervals?: readonly string[]): Unworded<LegendChannel> | null {
  if (!isOdViz(viz)) return null;
  const { from, to } = endColors(style, viz);
  const destination: LegendEntry[] = to ? [{ key: DESTINATION_KEY, label: "destination", color: to }] : [];
  const classed = paintChannel("stroke", from, viz, intervals);
  if (classed) return { ...classed, entries: [...classed.entries, ...destination] };
  if (from.type !== "constant" || !to) return null;
  return {
    channel: "stroke",
    attribute: "Origin to destination",
    kind: "categorical",
    entries: [{ key: ORIGIN_KEY, label: "origin", color: from.color }, ...destination],
  };
}

const POINT_COUNT = "Point count";

/** Clusters say their count by size, and what they are colored by in the
 * steps of the colors that the map draws them in. */
function clusterLegend(style: LayerStyle, viz: ClusterViz, ends: ClusterEnds | null): Legend {
  const colored = viz.color === "fixed" ? null : viz.color;
  const attribute = !colored || colored.fn === "count" ? POINT_COUNT : `${colored.fn} ${colored.attribute}`;
  return {
    paints: colored
      ? [{
          channel: "color",
          heading: "color",
          attribute,
          words: colored.fn === "count" ? POINT_COUNT : wordsTogether([{ name: attribute, counts: colored }])(attribute),
          kind: "continuous",
          entries: [],
          ramp: {
            colors: [...(ends ? clusterColors(ends) : CLUSTER_COLORS)],
            labels: ends ? [formatCompact(ends[0]), formatCompact(ends[1])] : ["fewer", "more"],
            stepped: true,
          },
        }]
      : [],
    sizes: [{
      key: CLUSTER_COUNT_KEY,
      channel: "radius",
      heading: "size",
      attribute: POINT_COUNT,
      words: POINT_COUNT,
      labels: ["fewer", "more"],
      range: [8, 28],
      ...(colored ? null : { color: representativeColor(style) }),
    }],
  };
}

/** The one color of a layer's marks, where they have one. */
const oneColor = (style: LayerStyle) => (style.fill.type === "constant" ? { color: style.fill.color } : null);

/** What each part is called in the style panel. */
const heading = (channel: LegendChannel["channel"] | SizeChannel["channel"], stroked: boolean): string =>
  channel === "stroke" ? (stroked ? "stroke" : "outline") : channel === "radius" ? "size" : channel;

/**
 * The legend of a layer's style: a block for every part of the marks that is
 * drawn and follows a column, and none for a setting that this map type does
 * not draw. Shared by builder and viewer so they never disagree. Null when
 * nothing follows a column (such a layer shows its one color).
 */
export function legendFor(style: LayerStyle, viz?: LayerViz, { geometryType, ends = null, intervals }: Seen = {}): Legend | null {
  if (viz?.type === "cluster") return clusterLegend(style, viz, ends);
  const drawn = drawnChannels(style, viz, geometryType);
  const draws = <Part>(channel: DrawnChannel, part: Part | null | undefined | false) => (drawn.has(channel) && part ? part : null);
  const ofEnds = viz && isOdViz(viz) ? viz : null;
  const paints = [
    draws("fill", paintChannel("fill", style.fill, viz, intervals)),
    draws("stroke", ofEnds ? endsChannel(style, ofEnds, intervals) : style.strokeBy && paintChannel("stroke", style.strokeBy, viz, intervals)),
  ].filter((p) => p !== null);
  const sizes = [
    draws("radius", style.pointRadiusBy && { ...sizeChannel("radius", style.pointRadiusBy), ...(drawn.has("fill") ? oneColor(style) : null) }),
    draws("width", style.strokeWidthBy && sizeChannel("width", style.strokeWidthBy)),
    draws("height", heightChannel(style, viz)),
  ].filter((s) => s !== null);
  if (paints.length === 0 && sizes.length === 0) return null;
  // Cells rise by an aggregate of their own. Where it is the one that colors
  // them, both go by one name, which otherwise would stand there twice for two.
  const counts = viz && isAggregated(viz) ? viz.elevation?.aggregate : undefined;
  const asColored = counts && viz && isAggregated(viz) && JSON.stringify(counts) === JSON.stringify(viz.aggregate)
    && paints.some((paint) => paint.attribute === AGG_VALUE);
  const nameOf = ({ channel, attribute }: { channel: string; attribute: string }) => (channel === "height" && asColored ? AGG_VALUE : attribute);
  const words = wordsTogether([...paints, ...sizes].map((one) => ({
    name: nameOf(one),
    counts: one.channel === "height" ? counts : cellCounts(viz, one.attribute),
  })));
  const stroked = ofEnds !== null || geometryType === "LINESTRING";
  const worded = <Channel extends { channel: LegendChannel["channel"] | SizeChannel["channel"]; attribute: string }>(one: Channel) =>
    ({ ...one, heading: heading(one.channel, stroked), words: words(nameOf(one)) });
  return { paints: paints.map(worded), sizes: sizes.map(worded) };
}

/**
 * The one colour an all-constant layer draws: the stroke where the
 * geometry is stroked — line features, O→D paths — and where nothing is
 * filled, the fill elsewhere. Null when the style has data-driven channels
 * (the legend shows those instead), when nothing is drawn, or when the
 * visualization owns its own presentation (heatmap density, cluster counts).
 */
export function constantSwatch(
  style: LayerStyle,
  viz?: LayerViz,
  geometryType?: string | null,
): RgbaColor | null {
  if (viz?.type === "heatmap" || viz?.type === "cluster") return null;
  if (legendFor(style, viz, { geometryType }) !== null) return null;
  const drawn = drawnChannels(style, viz, geometryType);
  if (drawn.has("fill")) return style.fill.type === "constant" ? style.fill.color : style.stroke;
  return drawn.has("stroke") ? style.stroke : null;
}

/** What a layer's legend shows that somebody can name: the keys of its lines,
 * and the parts of the marks whose column or count stands over them. */
export function shownParts(style: LayerStyle, viz?: LayerViz, geometryType?: string | null): { lines: string[]; channels: LegendChannelKey[] } {
  if (viz?.type === "heatmap") return { lines: [HEATMAP_KEY], channels: [] };
  const { paints = [], sizes = [] } = legendFor(style, viz, { geometryType }) ?? {};
  return {
    lines: [...paints.flatMap((paint) => paint.entries), ...sizes].map((line) => line.key),
    channels: [...paints, ...sizes].map(({ channel }) => channel),
  };
}
