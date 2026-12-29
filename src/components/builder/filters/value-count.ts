import type { FieldStats } from "@/lib/layer-fields";
import type { LayerFilter } from "@/lib/viz";

/** "Keeps 11 of 12 values": the number apart from the words around it. */
export interface Kept {
  readonly verb: "Keeps" | "Leaves out";
  readonly count: string;
  readonly noun: "value" | "values";
}

const noun = (n: number) => (n === 1 ? "value" : "values");

/**
 * How much of its field a filter on values keeps, over the values the field
 * has now: one it names that the data no longer has counts for nothing. Null
 * while the values are not read, or where there are none to count.
 *
 * Past the listed values the field has more, so there the values the filter
 * names are counted: what it keeps, or what it leaves out.
 */
export function keptValues(filter: Extract<LayerFilter, { kind: "values" }>, stats: FieldStats | undefined): Kept | null {
  if (stats?.kind !== "text" || stats.values.length === 0) return null;
  const named = new Set(filter.values);
  if (stats.truncated) return { verb: filter.exclude ? "Leaves out" : "Keeps", count: String(named.size), noun: noun(named.size) };
  const kept = stats.values.filter((value) => named.has(value) !== Boolean(filter.exclude)).length;
  return { verb: "Keeps", count: `${kept} of ${stats.values.length}`, noun: noun(stats.values.length) };
}
