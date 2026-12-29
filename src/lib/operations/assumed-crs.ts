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

/** What a run does with the shapes of its inputs. */
export type ShapeWork = "measures" | "works on shapes" | "neither";

/** The same for every run of a tool, or `measures` when this parameter has, or
 * lists, one of these values and `works on shapes` when it has none. */
type ToolWork = ShapeWork | { parameter: string; measuring: string[] };

/**
 * Whether a tool measures a distance or an area, works on its shapes without
 * measuring, or does neither, for every tool of the catalog.
 *
 * The parameters decide, not the tool alone: the same filter measures for
 * "within a distance" and only compares positions for "intersects". A tool
 * that leaves its rows' shapes as they came does neither. One that is not in
 * this table fails a test.
 */
export const TOOL_WORK: Record<string, ToolWork> = {
  sql_step: "neither",
  spatial_join: "works on shapes",
  buffer: "measures",
  // x and y are the coordinates as they are stored.
  measure_columns: { parameter: "measures", measuring: ["area", "length"] },
  nearest_join: "measures",
  filter_by_location: { parameter: "relation", measuring: ["within_distance"] },
  clip: "works on shapes",
  difference: "works on shapes",
  union: "works on shapes",
  dissolve: "works on shapes",
  group_summarize: "neither",
  centroid: "works on shapes",
  convex_hull: "works on shapes",
  // Its tolerance is a distance on the ground.
  simplify: "measures",
  filter_rows: "neither",
  join_by_key: "neither",
  h3_cell: "works on shapes",
  hotspot: "works on shapes",
  cluster_by_distance: "measures",
  geocode_addresses: "neither",
  // The distances are the routing service's; what an assumption moves here is the start.
  isochrone: "works on shapes",
};

export function shapeWork(operation: string, parameters: Record<string, unknown>): ShapeWork {
  const work = TOOL_WORK[operation] ?? "neither";
  if (typeof work === "string") return work;
  const given = [parameters[work.parameter]].flat();
  return given.some((value) => work.measuring.includes(String(value))) ? "measures" : "works on shapes";
}

/** "“a”", "“a” and “b”", "“a”, “b” and “c”". An input read twice is named once. */
function named(inputs: readonly string[]): string {
  const names = [...new Set(inputs)].map((name) => `“${name}”`);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The warnings of a run over these inputs: none when every one declared its
 * coordinate system, and none for a tool that does not touch their shapes. */
export function assumedCrsWarnings(
  operation: string,
  parameters: Record<string, unknown>,
  assumed: readonly string[],
): string[] {
  const work = shapeWork(operation, parameters);
  if (assumed.length === 0 || work === "neither") return [];
  return [`${work === "measures" ? "Measurements" : "Positions"} may be off. ${named(assumed)} came without a coordinate system, so WGS 84 was assumed.`];
}
