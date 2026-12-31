import type { LayerField } from "@/lib/layer-service";
import { isNestedType } from "@/lib/nested-text";
import { cellCounts, countedWords } from "@/lib/style/field-name";
import { AGG_COUNT, AGG_VALUE, type LayerViz } from "@/lib/viz";

/**
 * The columns a layer's settings offer, with the words they are listed by: a
 * column's own name, and for a cell what it counts, whose two columns the app
 * made and named `value` and `count`.
 */
export interface OfferedField extends LayerField {
  words: string;
}

/** What a cell's column counts, in words; null for a column of the data. */
export function cellWords(viz: LayerViz, name: string, inside = false): string | null {
  const counts = cellCounts(viz, name);
  if (counts === undefined) return null;
  return counts.fn === "count" ? `${inside ? "c" : "C"}ount of points` : countedWords(counts, inside);
}

/** Every column. Where cells are counted by their points the two hold the same
 * number: the one in use is offered, else the first. */
export function namedFields(fields: readonly LayerField[], viz: LayerViz, inUse: readonly (string | null)[] | null): OfferedField[] {
  const twice = cellCounts(viz, AGG_VALUE)?.fn === "count"
    ? (inUse?.includes(AGG_COUNT) && !inUse.includes(AGG_VALUE) ? AGG_VALUE : AGG_COUNT)
    : null;
  return fields.filter(({ name }) => name !== twice).map((field) => ({ ...field, words: cellWords(viz, field.name) ?? field.name }));
}

/** The columns a color can follow. Lists, rows, maps and documents give no
 * categories a person could read; one already in use stays. */
export const colorFields = (fields: readonly LayerField[], viz: LayerViz, inUse: string | null): OfferedField[] =>
  namedFields(fields.filter(({ name, type }) => name === inUse || !isNestedType(type)), viz, [inUse]);
