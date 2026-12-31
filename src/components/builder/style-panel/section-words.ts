import type { FillPaint, LabelStyle, LayerStyle } from "@/lib/style/style";
import { effectiveStyle, isAggregated, isOdViz, type LayerFilter, type LayerViz } from "@/lib/viz";
import type { GeometryKind } from "../render-data";
import { DRAWN_AS, plain } from "../unsaved/layer-fields";
import { cellWords } from "./offered-fields";

/**
 * What a closed section of the layer panel says is set, in the words the
 * controls inside it use. A section reads what the map draws, so a value the
 * drawing has no use for is not named.
 */
const NONE = "None";

/** What each type draws of a layer's look. The rest is kept for another type,
 * and a section that holds only that says None. */
const DRAWS: Record<LayerViz["type"], readonly ("fill" | "outline" | "label")[]> = {
  points: ["fill", "outline", "label"],
  hexbin: ["fill", "outline", "label"],
  grid: ["fill", "outline", "label"],
  icon: ["fill", "label"],
  arc: ["outline", "label"],
  line: ["outline", "label"],
  cluster: ["fill"],
  heatmap: [],
};

/** What the type that draws the features as they are is called: by what they
 * are. */
const AS_THEY_ARE: Record<NonNullable<GeometryKind>, string> = { point: "Points", line: "Path", polygon: "Polygons", mixed: "Features" };
export const typeWords = (type: LayerViz["type"], kind: GeometryKind): string =>
  type === "points" ? AS_THEY_ARE[kind ?? "point"] : DRAWN_AS[type];

const paintWords = (paint: FillPaint, viz: LayerViz): string => (paint.type === "constant" ? "Single color" : `By ${cellWords(viz, paint.attribute, true) ?? paint.attribute}`);

/** Cells take their own fill, the one the panel edits for them. */
export const fillWords = (fill: FillPaint, viz: LayerViz): string => (DRAWS[viz.type].includes("fill") ? paintWords(fill, viz) : NONE);

/** The outline, or the stroke of lines, arcs and the lines between two places. */
export function strokeWords(style: LayerStyle, viz: LayerViz, raised: boolean): string {
  if (!DRAWS[viz.type].includes("outline")) return NONE;
  if (raised) return "Off in 3D";
  const drawn = effectiveStyle(style, viz);
  const color = drawn.strokeBy ? paintWords(drawn.strokeBy, viz) : "Single color";
  // Between two places something is always drawn, however thin.
  if ((drawn.strokeWidthBy ? drawn.strokeWidthBy.range[1] : drawn.strokeWidth) <= 0 && !isOdViz(viz)) return NONE;
  if (drawn.strokeWidthBy) return `${color}, by ${drawn.strokeWidthBy.attribute}`;
  return `${color}, ${plain(drawn.strokeWidth)}`;
}

/** Cells are labelled with their value, everything else with a field. */
export function labelWords(label: LabelStyle | undefined, viz: LayerViz): string {
  if (!label || !DRAWS[viz.type].includes("label")) return NONE;
  if (isAggregated(viz)) return `On, ${plain(label.size)}`;
  return label.attribute ? `${label.attribute}, ${plain(label.size)}` : NONE;
}

export const filterWords = (filters: readonly LayerFilter[]): string =>
  filters.length === 0 ? NONE : [...new Set(filters.map((filter) => filter.field))].join(", ");

/** The fields of a tooltip or a pop-up; null is the automatic choice. One the
 * drawing does not have, as cells have none of their points' fields, is not
 * shown and not counted. While none is known, the choice stands as it is. */
export function fieldWords(chosen: readonly string[] | null, there: readonly { name: string }[]): string {
  if (chosen === null) return "Automatic";
  const shown = there.length === 0 ? chosen : chosen.filter((name) => there.some((field) => field.name === name));
  return shown.length === 0 ? NONE : `${shown.length} ${shown.length === 1 ? "field" : "fields"}`;
}

/** How many things a section holds: the number beside its name, and what a
 * screen reader hears in its place. */
export interface Tally {
  readonly shown: string;
  readonly said: string;
}
export const filterTally = (filters: readonly LayerFilter[]): Tally | null =>
  filters.length === 0 ? null : { shown: String(filters.length), said: `${filters.length} ${filters.length === 1 ? "filter" : "filters"}` };

/** The sections a short panel starts open: how the layer is drawn, and the one
 * that holds its color. A line has no area, and what runs between two places
 * is colored by its stroke too. */
export function openAtFirst(kind: GeometryKind, viz: LayerViz): ReadonlySet<string> {
  return new Set(["viz", kind === "line" || isOdViz(viz) ? "stroke" : "fill"]);
}
