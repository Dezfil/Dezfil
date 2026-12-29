import type { FillPaint, LabelStyle, LayerStyle } from "@/lib/style/style";
import { effectiveStyle, isAggregated, isOdViz, type LayerFilter, type LayerViz } from "@/lib/viz";
import type { GeometryKind } from "../render-data";
import { DRAWN_AS, plain } from "../unsaved/layer-fields";

/**
 * What a closed section of the layer panel says is set, in the words the
 * controls inside it use. A section reads what the map draws, so a value the
 * drawing has no use for is not named.
 */
const NONE = "None";

/** What the type that draws the features as they are is called: by what they
 * are. */
const AS_THEY_ARE: Record<NonNullable<GeometryKind>, string> = { point: "Points", line: "Path", polygon: "Polygons", mixed: "Features" };
export const typeWords = (type: LayerViz["type"], kind: GeometryKind): string =>
  type === "points" ? AS_THEY_ARE[kind ?? "point"] : DRAWN_AS[type];

export const paintWords = (paint: FillPaint): string => (paint.type === "constant" ? "Single color" : `By ${paint.attribute}`);

/** The outline, or the stroke of lines, arcs and the lines between two places. */
export function strokeWords(style: LayerStyle, viz: LayerViz, raised: boolean): string {
  if (raised) return "Off in 3D";
  const drawn = effectiveStyle(style, viz);
  const color = drawn.strokeBy ? paintWords(drawn.strokeBy) : "Single color";
  if (drawn.strokeWidthBy) return `${color}, by ${drawn.strokeWidthBy.attribute}`;
  // Between two places something is always drawn, however thin.
  if (drawn.strokeWidth <= 0 && !isOdViz(viz)) return NONE;
  return `${color}, ${plain(drawn.strokeWidth)}`;
}

/** Cells are labelled with their value, everything else with a field. */
export function labelWords(label: LabelStyle | undefined, viz: LayerViz): string {
  if (!label) return NONE;
  if (isAggregated(viz)) return `On, ${plain(label.size)}`;
  return label.attribute ? `${label.attribute}, ${plain(label.size)}` : NONE;
}

export const filterWords = (filters: readonly LayerFilter[]): string =>
  filters.length === 0 ? NONE : [...new Set(filters.map((filter) => filter.field))].join(", ");

/** The fields of a tooltip or a pop-up; null is the automatic choice. */
export function fieldWords(fields: readonly string[] | null): string {
  if (fields === null) return "Automatic";
  return fields.length === 0 ? NONE : `${fields.length} ${fields.length === 1 ? "field" : "fields"}`;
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
