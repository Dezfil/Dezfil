import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { closeMetadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { compileOperation } from "./compile";
import { settingsProblem } from "./settings-problem";

/**
 * The check of the settings alone stands in for a run's own admission while
 * the input is still to be made. It must never refuse what the run accepts,
 * and it finds a missing or impossible value where the run would.
 */

const POINTS = "pts", AREAS = "areas";
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.env.DEZFIL_DATA_DIR!, "settings-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
  vi.stubEnv("DEZFIL_ISOCHRONE_URL", "http://127.0.0.1:9/ors/v2/isochrones");
  closeMetadataDb(); resetQueryInstance();
  await writeFile(path.join(dir, "pts.csv"), "town,n,lon,lat\nalex,1,13.41,52.52\nzoo,5,13.33,52.51\nzoo,9,13.35,52.50\n");
  await ingestFile(testAccountScope(), path.join(dir, "pts.csv"), "pts.csv");
  const ring = (x: number) => [[[x, 52], [x + 0.1, 52], [x + 0.1, 52.1], [x, 52.1], [x, 52]]];
  await writeFile(path.join(dir, "areas.geojson"), JSON.stringify({ type: "FeatureCollection", features: [13, 13.3].map((x, i) => ({
    type: "Feature", properties: { area: `a${i}` }, geometry: { type: "Polygon", coordinates: ring(x) } })) }));
  await ingestFile(testAccountScope(), path.join(dir, "areas.geojson"), "areas.geojson");
}, 60_000);
afterAll(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

/** One set of settings each tool accepts, as sparse as it accepts them. */
const ACCEPTED: Record<string, Record<string, unknown>> = {
  sql_step: { sql: "SELECT 1 AS n" },
  spatial_join: { left: AREAS, right: POINTS, carry: [{ aggregate: "count" }] },
  buffer: { input: POINTS, distance: 10 },
  measure_columns: { input: AREAS, measures: ["area"] },
  nearest_join: { left: POINTS, right: AREAS },
  filter_by_location: { input: POINTS, mask: AREAS },
  clip: { input: POINTS, clip: AREAS },
  difference: { input: POINTS, erase: AREAS },
  union: { left: AREAS, right: AREAS },
  dissolve: { input: AREAS },
  group_summarize: { input: POINTS, aggregates: [{ aggregate: "count" }] },
  centroid: { input: AREAS },
  convex_hull: { input: POINTS },
  simplify: { input: AREAS, tolerance: 5 },
  filter_rows: { input: POINTS, field: "town", value: "zoo" },
  join_by_key: { left: POINTS, right: POINTS, left_key: "town", right_key: "town" },
  h3_cell: { input: POINTS, resolution: 8 },
  hotspot: { input: POINTS, resolution: 8 },
  cluster_by_distance: { input: POINTS, distance: 100 },
  isochrone: { input: POINTS, bands: [5, 10] },
};

const refusal = async (operation: string, params: Record<string, unknown>) => {
  try { await compileOperation(testAccountScope(), operation, params, { rows: false }); return null; } catch (error) { return error as { code: string; message: string }; }
};

it.each(Object.entries(ACCEPTED))("accepts what %s runs with, and misses what it cannot run without", async (operation, sparse) => {
  const whole: Record<string, unknown> = { ...sparse, name: "out" };
  expect(await refusal(operation, whole)).toBeNull();
  expect(settingsProblem(operation, whole)).toBeNull();
  for (const key of Object.keys(whole)) {
    const without = { ...whole }; delete without[key];
    const problem = settingsProblem(operation, without);
    // Never stricter than the run itself.
    if (problem) expect(await refusal(operation, without)).toMatchObject({ code: "invalid_request" });
    if (key !== "resolution") expect(problem?.message, key).toContain(`"${key}"`);
  }
}, 60_000);

it.each([
  ["buffer", { distance: -5 }, `"distance" must be a positive number of metres on the ground.`],
  ["buffer", { distance: "12" }, `"distance" must be a positive number of metres on the ground.`],
  ["buffer", { distance: 1e9 }, /^"distance" must be at most /],
  ["h3_cell", { resolution: 99 }, /^"resolution" must be between 0 and 15\./],
  ["hotspot", { value: "sum" }, /^The Hotspot .* needs a "field" parameter\.$/],
  ["isochrone", { bands: [5, 5] }, "Each band is asked once. 5 appears twice."],
  ["isochrone", { travel_mode: "rowing" }, /^"rowing" is not a way of travelling /],
  ["filter_by_location", { relation: "within_distance" }, `The Filter by location needs a "distance" parameter.`],
  ["join_by_key", { left_key: "" }, `The Join by key needs a column of the first dataset ("left_key").`],
] as const)("%s with %j is refused as its run refuses it", async (operation, change, message) => {
  const params = { ...ACCEPTED[operation], name: "out", ...change };
  const problem = settingsProblem(operation, params);
  expect(problem?.message).toEqual(typeof message === "string" ? message : expect.stringMatching(message));
  expect(await refusal(operation, params)).toMatchObject({ code: problem!.code, message: problem!.message });
}, 60_000);

it("leaves a setting alone that is no part of the question", () => {
  expect(settingsProblem("filter_by_location", { ...ACCEPTED.filter_by_location, name: "out", relation: "intersects", distance: -4 })).toBeNull();
  expect(settingsProblem("filter_rows", { input: POINTS, field: "town", comparison: "is_null", name: "out" })).toBeNull();
});
