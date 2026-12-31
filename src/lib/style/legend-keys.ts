import { isAggregated, isOdViz, POINTS_VIZ, type Aggregate, type LayerViz } from "../viz";
import { cellCounts } from "./field-name";
import type { FillPaint, LayerStyle } from "./style";

/**
 * What each line of a legend stands for, as a key: a class of a column, a
 * category, a size. A label somebody typed belongs to its key, so it stays
 * with what it names when lines are added, leave or change their place.
 *
 * Labels were kept by position before, and the API still takes and gives them
 * so. `positionKeys` is that order. It is part of what is stored and never
 * changes: a line the legend gets anew has a key and no position.
 */

/** The labels of a legend by the keys of its lines. */
export type LegendLabels = Record<string, string>;
/** The two forms labels are stored in: by position, or by key. */
export type StoredLabels = (string | null)[] | LegendLabels | null;
/** What decides the lines of a layer's legend. */
export interface LegendSource {
  style: LayerStyle;
  viz?: LayerViz;
}

type PaintChannel = "fill" | "stroke";

export const HEATMAP_KEY = "heatmap:density";
export const CLUSTER_COUNT_KEY = "cluster:count";
export const ORIGIN_KEY = "ends:origin";
export const DESTINATION_KEY = "ends:destination";

/** ":" parts a key, so a column's own is written "%3A". */
const part = (name: string) => name.replace(/%/g, "%25").replace(/:/g, "%3A");
const counted = (counts: Aggregate) => (counts.fn === "count" ? "count()" : `${counts.fn}(${part(counts.attribute)})`);

/** A column of the layer, or what its cells count. */
function sourcePart(attribute: string, viz: LayerViz | undefined): string {
  const counts = cellCounts(viz, attribute);
  return counts ? counted(counts) : part(attribute);
}

/** The keys of the lines a color rule makes, in their order: a category by its
 * value, a class by its place among how many. A smooth scale has no line. */
export function paintKeys(channel: PaintChannel, paint: FillPaint, viz?: LayerViz): string[] {
  if (paint.type === "constant" || paint.type === "continuous") return [];
  const of = `${channel}:${sourcePart(paint.attribute, viz)}`;
  if (paint.type === "categorical") return [...paint.map.map((entry) => `${of}:=${entry.value}`), `${of}:other`];
  return paint.colors.map((_, i) => `${of}:${i + 1}/${paint.colors.length}`);
}

/** The key of a size that follows a column. */
export const sizeKey = (channel: "radius" | "width" | "height", attribute: string) => `${channel}:${part(attribute)}`;
/** The key of the height of hex bins and grid cells. */
export const cellHeightKey = (counts: Aggregate) => `height:${counted(counts)}`;

/**
 * What each position of a list of labels names: the classes of the fill, the
 * two ends of an arc, the classes of the outline, then radius, width and
 * height, each where the layer's look has one. Also where the map does not
 * draw it, as the outline of raised shapes: that is how the lists were made.
 */
export function positionKeys({ style, viz = POINTS_VIZ }: LegendSource): string[] {
  if (viz.type === "heatmap") return [HEATMAP_KEY];
  if (viz.type === "cluster") return [CLUSTER_COUNT_KEY];
  if (isAggregated(viz)) {
    const { aggregate, elevation } = viz;
    const ownHeight = elevation && JSON.stringify(elevation.aggregate) !== JSON.stringify(aggregate);
    return [...paintKeys("fill", viz.fill ?? style.fill, viz), ...(ownHeight ? [cellHeightKey(elevation.aggregate)] : [])];
  }
  const { fill, strokeBy, pointRadiusBy, strokeWidthBy, heightBy } = style;
  const ownHeight = viz.type === "points" && heightBy && (fill.type === "constant" || fill.attribute !== heightBy.attribute);
  return [
    ...(isOdViz(viz) ? (viz.targetColor ? [ORIGIN_KEY, DESTINATION_KEY] : []) : paintKeys("fill", fill, viz)),
    ...(strokeBy ? paintKeys("stroke", strokeBy, viz) : []),
    ...(pointRadiusBy ? [sizeKey("radius", pointRadiusBy.attribute)] : []),
    ...(strokeWidthBy ? [sizeKey("width", strokeWidthBy.attribute)] : []),
    ...(ownHeight ? [sizeKey("height", heightBy.attribute)] : []),
  ];
}

const filled = (labels: LegendLabels): LegendLabels | null => (Object.keys(labels).length ? labels : null);
const named = (list: readonly (string | null)[], keys: readonly string[]) =>
  Object.fromEntries(keys.flatMap((key, i) => { const text = list[i]?.trim(); return text ? [[key, text]] : []; }));

/** Stored labels by what each one names. */
export function labelsByKey(stored: StoredLabels | undefined, source: LegendSource): LegendLabels | null {
  if (!stored) return null;
  if (!Array.isArray(stored)) return filled(stored);
  // A layer that became a heatmap kept the list of its classes, whose first
  // label then stood at the density as well.
  const classes = source.viz?.type === "heatmap" && stored.length > 1 ? positionKeys({ style: source.style }) : [];
  return filled({ ...named(stored, classes), ...named(stored, positionKeys(source)) });
}

/** The labels in the order of the positions, for whoever reads a list. */
export function labelsByPosition(labels: LegendLabels | null, source: LegendSource): (string | null)[] | null {
  if (!labels) return null;
  const list = positionKeys(source).map((key) => labels[key] ?? null);
  return list.some((label) => label !== null) ? list : null;
}

/** Labels as a layer carries them: by key where it says so, else its list. */
export interface CarriedLabels extends LegendSource {
  legendLabels?: (string | null)[] | null;
  legendLabelsByKey?: LegendLabels | null;
}

/** A layer's labels by key, whichever form it carries. */
export function legendLabelsOf(layer: CarriedLabels): LegendLabels | null {
  return layer.legendLabelsByKey !== undefined ? layer.legendLabelsByKey : labelsByKey(layer.legendLabels, layer);
}

/** How many labels a layer keeps. Past it, those whose line the legend does
 * not show leave first, the oldest before the others. */
export const LEGEND_LABELS_KEPT = 200;

/** The labels after the lines that show were edited. Those of lines that do
 * not show stay, for when they come back. */
export function withShownLabels(all: LegendLabels | null, shown: ReadonlyMap<string, string | null>): LegendLabels | null {
  const typed = [...shown].flatMap(([key, text]) => (text?.trim() ? [[key, text.trim()] as const] : []));
  const away = Object.entries(all ?? {}).filter(([key]) => !shown.has(key));
  return filled(Object.fromEntries([...away.slice(Math.max(0, away.length + typed.length - LEGEND_LABELS_KEPT)), ...typed]));
}

const sorted = (labels: LegendLabels | null) => JSON.stringify(Object.entries(labels ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));

/**
 * What a write leaves stored, or undefined where it leaves the labels alone.
 *
 * A list is stored as it came, unless there are labels it has no position for.
 * A stored list is read by the look it was made for before that look changes
 * its lines. A layer sent back whole carries both forms: the one that differs
 * from what is stored is meant.
 */
export function labelsAfterWrite(
  now: { stored: StoredLabels } & LegendSource,
  sent: { legendLabels?: (string | null)[] | null; legendLabelsByKey?: LegendLabels | null },
  next: LegendSource,
): StoredLabels | undefined {
  const held = labelsByKey(now.stored, now);
  let { legendLabels: list, legendLabelsByKey: keyed } = sent;
  if (list !== undefined && keyed !== undefined) {
    if (sorted(keyed) !== sorted(held)) list = undefined;
    else {
      keyed = undefined;
      const given = Array.isArray(now.stored) ? now.stored : labelsByPosition(held, now);
      if (JSON.stringify(list) === JSON.stringify(given)) list = undefined;
    }
  }
  if (keyed !== undefined) return keyed && withShownLabels(null, new Map(Object.entries(keyed)));
  if (list === null) return null;
  if (list !== undefined) {
    const places = new Set(positionKeys(next));
    const placeless = Object.entries(held ?? {}).filter(([key]) => !places.has(key));
    return placeless.length ? { ...Object.fromEntries(placeless), ...labelsByKey(list, next) } : list;
  }
  if (!Array.isArray(now.stored) || positionKeys(now).join("\n") === positionKeys(next).join("\n")) return undefined;
  return held;
}
