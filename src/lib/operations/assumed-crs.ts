/**
 * What a caller is told when an input came without a coordinate system.
 *
 * The run is computed all the same: a CSV with longitude and latitude columns
 * is always an assumption, and refusing it would stop the most common import
 * there is. So the sentence says what may be wrong. That is a number of metres
 * where the run measures, and the place of things where it does not.
 *
 * Written once, because the check before a run, the run, a workflow's step and
 * the API all say it, and the assistant reads it.
 */

/** Always, never, or when this parameter has, or lists, one of these values. */
type Measures = boolean | { parameter: string; values: string[] };

/**
 * Which runs measure a distance or an area, for every tool of the catalog.
 *
 * The parameters decide, not the tool alone: the same filter measures for
 * "within a distance" and only compares positions for "intersects". A tool
 * that is not in this table fails a test.
 */
export const MEASURING: Record<string, Measures> = {
  sql_step: false,
  spatial_join: false,
  buffer: true,
  // x and y are the coordinates as they are stored.
  measure_columns: { parameter: "measures", values: ["area", "length"] },
  nearest_join: true,
  filter_by_location: { parameter: "relation", values: ["within_distance"] },
  clip: false,
  difference: false,
  union: false,
  dissolve: false,
  group_summarize: false,
  centroid: false,
  convex_hull: false,
  // Its tolerance is a distance on the ground.
  simplify: true,
  filter_rows: false,
  join_by_key: false,
  h3_cell: false,
  hotspot: false,
  cluster_by_distance: true,
  geocode_addresses: false,
  // The distances are the routing service's; what an assumption moves here is the start.
  isochrone: false,
};

export function runMeasures(operation: string, parameters: Record<string, unknown>): boolean {
  const decided = MEASURING[operation] ?? false;
  if (typeof decided === "boolean") return decided;
  return [parameters[decided.parameter]].flat().some((value) => decided.values.includes(String(value)));
}

/** "“a”", "“a” and “b”", "“a”, “b” and “c”". An input read twice is named once. */
function named(inputs: readonly string[]): string {
  const names = [...new Set(inputs)].map((name) => `“${name}”`);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The warnings of a run over these inputs, none when every one declared its coordinate system. */
export function assumedCrsWarnings(
  operation: string,
  parameters: Record<string, unknown>,
  assumed: readonly string[],
): string[] {
  if (assumed.length === 0) return [];
  const at = runMeasures(operation, parameters) ? "Measurements" : "Positions";
  return [`${at} may be off. ${named(assumed)} came without a coordinate system, so WGS 84 was assumed.`];
}
