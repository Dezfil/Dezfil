import type { LabelStyle, LayerStyle, SizeScale } from "@/lib/style/style";
import type { Aggregate, ClusterViz, HeatmapViz, HexbinViz, IconViz, LayerViz, OdViz } from "@/lib/viz";
import { formatCellKm } from "../style-panel/size-rows";

/**
 * Every setting of a layer's look, and what is said of it when it changed.
 * Each table is complete over its type, so a setting added to the product
 * does not compile until it has words here.
 */

/** Says what changed, in a few words that can stand in a list. */
type Says = (before: unknown, after: unknown) => string;

/** One changed setting: where it is stored, which the marks go by, and its
 * words. */
export interface FieldChange {
  /** "style.opacity", "style.label.size", "viz.cellKm". */
  path: string;
  words: string;
}

const canonical = (value: unknown): string =>
  JSON.stringify(value ?? null, (_, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner);

/** Whether two stored values are the same, however their keys are ordered.
 * An absent value is null; a null inside one keeps its own meaning. */
export const same = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

/** As a slider's row writes it. */
export const plain = (value: number) => String(Number(value.toFixed(2)));
const isNumber = (value: unknown): value is number => typeof value === "number";
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

const changed = (name: string): Says => () => `${name} changed`;
const number = (name: string, write: (value: number) => string = plain, standard?: number): Says => (before, after) => {
  const was = before ?? standard, is = after ?? standard;
  return isNumber(was) && isNumber(is) ? `${name} ${write(was)} to ${write(is)}` : `${name} changed`;
};
const word = (name: string, standard?: string): Says => (before, after) => {
  const was = before ?? standard, is = after ?? standard;
  return isText(was) && isText(is) ? `${name} ${was} to ${is}` : isText(is) ? `${name} ${is}` : `${name} changed`;
};
const aggregate = (value: unknown): string | null => {
  const read = value as Aggregate | null | undefined;
  if (!read || typeof read !== "object") return null;
  return read.fn === "count" ? "count" : `${read.fn} of ${read.attribute}`;
};

/** What a kind of drawing is called where it is chosen. */
export const DRAWN_AS: Record<LayerViz["type"], string> = {
  points: "Points", arc: "Arc", line: "Line", cluster: "Cluster", icon: "Icon", hexbin: "Hex bins", grid: "Grid", heatmap: "Heatmap",
};

const STYLE: Record<Exclude<keyof LayerStyle, "label">, Says> = {
  fill: changed("fill color"),
  fillOpacity: number("fill opacity"),
  stroke: changed("outline color"),
  strokeOpacity: number("stroke opacity"),
  strokeWidth: number("outline width"),
  pointRadius: number("point size"),
  opacity: number("layer opacity"),
  strokeBy: changed("outline color"),
  pointRadiusBy: changed("point size"),
  strokeWidthBy: changed("outline width"),
  heightBy: (before, after) => {
    const was = before as SizeScale | null | undefined, is = after as SizeScale | null | undefined;
    if (!was || !is) return is ? `height by ${is.attribute}` : "height off";
    return was.attribute === is.attribute ? `max height ${plain(was.range[1])} to ${plain(is.range[1])}` : `height by ${was.attribute} to by ${is.attribute}`;
  },
};

const LABEL: Record<keyof LabelStyle, Says> = {
  attribute: word("label text"),
  size: number("label size"),
  textPaint: changed("label color"),
  color: changed("label color"),
  haloPaint: changed("label halo"),
  haloWidth: number("label halo width"),
  haloColor: changed("label halo color"),
  weight: word("label weight", "normal"),
  anchor: word("label anchor", "center"),
  offsetX: number("label offset x", plain, 0),
  offsetY: number("label offset y", plain, 0),
  rotation: number("label rotation", plain, 0),
  textCase: word("label case", "as-is"),
  maxChars: number("label length"),
  density: number("label density", plain, 0.5),
  zoomFloor: number("labels from zoom", plain, 0),
  priorityField: word("label priority"),
  cap: number("most labels"),
};

type Keys<T> = Exclude<keyof T, "type">;
const VIZ: Record<Keys<HexbinViz> | Keys<HeatmapViz> | Keys<OdViz> | Keys<IconViz> | Keys<ClusterViz>, Says> = {
  cellKm: number("cell size", formatCellKm),
  aggregate: (before, after) => `cells show ${aggregate(before)} to ${aggregate(after)}`,
  fill: changed("fill color"),
  elevation: changed("cell height"),
  radiusPx: number("radius"),
  intensity: number("intensity"),
  weight: (_, after) => (isText(after) ? `weight by ${after}` : "each point counts 1"),
  origin: changed("origin"),
  dest: changed("destination"),
  height: number("arc height"),
  targetColor: changed("target color"),
  glyph: word("icon"),
  customSvg: changed("icon"),
  color: changed("cluster color"),
  showCounts: (_, after) => (after ? "counts on" : "counts off"),
};

const STYLE_KEYS = Object.keys(STYLE) as (keyof typeof STYLE)[];
const LABEL_KEYS = Object.keys(LABEL) as (keyof typeof LABEL)[];
const VIZ_KEYS = Object.keys(VIZ) as (keyof typeof VIZ)[];

/** What the server fills in by itself is nobody's change. */
function written(viz: LayerViz): Record<string, unknown> {
  const fields = viz as unknown as Record<string, unknown>;
  const elevation = fields.elevation as { domain?: unknown } | undefined;
  return elevation ? { ...fields, elevation: { ...elevation, domain: undefined } } : fields;
}

export function vizChanges(before: LayerViz, after: LayerViz): FieldChange[] {
  if (before.type !== after.type) return [{ path: "viz.type", words: `drawn as ${DRAWN_AS[after.type]} instead of ${DRAWN_AS[before.type]}` }];
  const was = written(before), is = written(after);
  return VIZ_KEYS.filter((key) => !same(was[key], is[key]) && !(key === "fill" && is.fill === undefined))
    .map((key) => ({ path: `viz.${key}`, words: VIZ[key](was[key], is[key]) }));
}

/** A size by a field: the field's value range is read from the data. */
const scaled = (value: unknown): unknown => {
  const scale = value as SizeScale | null | undefined;
  return scale && typeof scale === "object" && "domain" in scale && "range" in scale ? { ...scale, domain: undefined } : value;
};
const SCALED = new Set<string>(["pointRadiusBy", "strokeWidthBy", "heightBy"] satisfies (keyof LayerStyle)[]);

export function styleChanges(before: LayerStyle, after: LayerStyle): FieldChange[] {
  const own = STYLE_KEYS.filter((key) => (SCALED.has(key) ? !same(scaled(before[key]), scaled(after[key])) : !same(before[key], after[key])))
    .map((key) => ({ path: `style.${key}`, words: STYLE[key](before[key], after[key]) }));
  const was = before.label, is = after.label;
  if (!was || !is) return was || is ? [...own, { path: "style.label", words: is ? "labels on" : "labels off" }] : own;
  return [...own, ...LABEL_KEYS.filter((key) => !same(was[key], is[key])).map((key) => ({ path: `style.label.${key}`, words: LABEL[key](was[key], is[key]) }))];
}

/** Which settings of a layer's look the panel's sections show, for a mark on
 * the heading of the one that holds an unsaved change. What no section shows
 * for this kind of drawing (a fill under a heatmap) belongs to the first, so
 * nothing changed goes unmarked. */
export function panelSections(kind: string | null, viz: LayerViz): Record<"viz" | "fill" | "stroke" | "label", readonly string[]> {
  const cells = viz.type === "hexbin" || viz.type === "grid", heatmap = viz.type === "heatmap", cluster = viz.type === "cluster";
  const fill = kind === "line" || heatmap || cluster ? [] : [cells ? "viz.fill" : "style.fill", "style.fillOpacity"];
  const stroke = heatmap || cluster || viz.type === "icon" ? [] : ["style.stroke", "style.strokeBy", "style.strokeWidth", "style.strokeWidthBy", "style.strokeOpacity"];
  const label = heatmap ? [] : ["style.label"];
  const elsewhere = new Set([...fill, ...stroke, ...label]);
  const all = ["viz.type", ...VIZ_KEYS.map((key) => `viz.${key}`), ...STYLE_KEYS.map((key) => `style.${key}`), "style.label", ...(heatmap ? ["tooltip", "popup"] : [])];
  return { viz: all.filter((path) => !elsewhere.has(path)), fill, stroke, label };
}
