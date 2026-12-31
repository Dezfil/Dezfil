import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { closeMetadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { findOperation, OPERATIONS } from "./catalog";
import { compileOperation } from "./compile";
import { settingsProblem } from "./settings-problem";

/**
 * The check of the settings alone stands in for a run's own admission while
 * the input is still to be made. It must never refuse what the run accepts,
 * and it finds a missing or impossible value where the run would.
 */

const POINTS = "pts", AREAS = "areas", ADDRESSES = "addresses";
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.env.DEZFIL_DATA_DIR!, "settings-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
  vi.stubEnv("DEZFIL_ISOCHRONE_URL", "http://127.0.0.1:9/ors/v2/isochrones");
  vi.stubEnv("DEZFIL_GEOCODER_URL", "http://127.0.0.1:9/search");
  closeMetadataDb(); resetQueryInstance();
  await writeFile(path.join(dir, "pts.csv"), "town,n,lon,lat\nalex,1,13.41,52.52\nzoo,5,13.33,52.51\nzoo,9,13.35,52.50\n");
  await ingestFile(testAccountScope(), path.join(dir, "pts.csv"), "pts.csv");
  await writeFile(path.join(dir, "addresses.csv"), "address,n\nAlexanderplatz,3\n");
  await ingestFile(testAccountScope(), path.join(dir, "addresses.csv"), "addresses.csv");
  const ring = (x: number) => [[[x, 52], [x + 0.1, 52], [x + 0.1, 52.1], [x, 52.1], [x, 52]]];
  await writeFile(path.join(dir, "areas.geojson"), JSON.stringify({ type: "FeatureCollection", features: [13, 13.3].map((x, i) => ({
    type: "Feature", properties: { area: `a${i}` }, geometry: { type: "Polygon", coordinates: ring(x) } })) }));
  await ingestFile(testAccountScope(), path.join(dir, "areas.geojson"), "areas.geojson");
}, 60_000);
afterAll(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

/** One set of settings each tool accepts, as sparse as it accepts them. The
 * tests walk the catalog, so a new tool needs its line here. */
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
  geocode_addresses: { input: ADDRESSES, column: "address" },
  isochrone: { input: POINTS, bands: [5, 10] },
};
const TOOLS = OPERATIONS.map(({ id }) => id);
/** A column of each dataset, for the settings that name one. */
const COLUMN: Record<string, string> = { [POINTS]: "town", [AREAS]: "area", [ADDRESSES]: "address" };

it("has settings for every tool of the catalog", () => {
  expect(Object.keys(ACCEPTED).sort()).toEqual([...TOOLS].sort());
});

const refusal = async (operation: string, params: Record<string, unknown>) => {
  try { await compileOperation(testAccountScope(), operation, params, { rows: false }); return null; } catch (error) { return error as { code: string; message: string; extra: Record<string, unknown> }; }
};

it.each(TOOLS)("accepts what %s runs with, and misses what it cannot run without", async (operation) => {
  const whole: Record<string, unknown> = { ...ACCEPTED[operation], name: "out" };
  expect(await refusal(operation, whole)).toBeNull();
  expect(settingsProblem(operation, whole)).toBeNull();
  for (const key of Object.keys(whole)) {
    const without = { ...whole }; delete without[key];
    const problem = settingsProblem(operation, without);
    // Never stricter than the run itself.
    if (problem) expect(await refusal(operation, without)).toMatchObject({ code: "invalid_request" });
    // What is missing is asked for in words, and named for a program beside them.
    expect(problem?.message, key).toMatch(key === "name" ? "The result needs a name." : /^Choose [a-z].+\.$/);
    expect(problem?.extra, key).toEqual({ parameter: key });
  }
}, 60_000);

it.each([
  ["buffer", { distance: -5 }, "The distance must be a number of metres, more than 0."],
  ["buffer", { distance: "12" }, "The distance must be a number of metres, more than 0."],
  ["buffer", { distance: 1e9 }, /^The distance must be at most /],
  ["h3_cell", { resolution: 99 }, /^The resolution must be between 0 and 15\./],
  ["hotspot", { value: "sum" }, "Choose the column to add up."],
  ["isochrone", { bands: [5, 5] }, "Each travel time is asked once. 5 appears twice."],
  ["filter_by_location", { relation: "within_distance" }, "Choose a distance."],
  ["filter_by_location", { relation: "intersects", distance: -4 }, "The distance must be a number of metres, more than 0."],
  ["filter_rows", { value: undefined }, "Choose a value."],
  ["filter_rows", { comparison: "less_than", value: null }, "Choose a value."],
  ["join_by_key", { left_key: "" }, "Choose a column of the first table."],
] as const)("%s with %j is refused as its run refuses it", async (operation, change, message) => {
  const params = { ...ACCEPTED[operation], name: "out", ...change };
  const problem = settingsProblem(operation, params);
  expect(problem?.message).toEqual(typeof message === "string" ? message : expect.stringMatching(message));
  expect(await refusal(operation, params)).toMatchObject({ code: problem!.code, message: problem!.message });
}, 60_000);

/** Every setting that is one of a few choices, and how it is spoken of. */
const CHOICES = OPERATIONS.flatMap(({ id, parameters }) => parameters.filter(({ type }) => type === "enum").map(({ name, options }) => [id, name, options!.join(", ")] as const));
const SPOKEN: Record<string, string> = {
  spatial_join: "How they match", filter_by_location: "How they match", filter_rows: "How to compare", hotspot: "What a cell counts", isochrone: "The way to travel",
};
it.each(CHOICES)("%s says which choices there are where its %s is none of them: %s", async (operation, setting, choices) => {
  for (const value of ["rowing", 5, 0, false, ["driving"], { [setting]: 1 }]) {
    const params = { ...ACCEPTED[operation], name: "out", [setting]: value };
    const said = [settingsProblem(operation, params), await refusal(operation, params)].map((one) => [one?.message, one?.extra]);
    const wrong = [`${SPOKEN[operation]} must be one of these: ${choices}.`, { parameter: setting }];
    expect(said, JSON.stringify(value)).toEqual([wrong, wrong]);
  }
  // Left out, it is the usual one.
  for (const none of [undefined, null, ""]) expect(settingsProblem(operation, { ...ACCEPTED[operation], name: "out", [setting]: none })?.extra?.parameter).not.toBe(setting);
}, 60_000);

it.each([
  ["measure_columns", "measures", "area", "Choose what to measure.", "What to measure must be a list of these: area, length, x, y."],
  ["group_summarize", "aggregates", "count", "Choose what to calculate.", "What to calculate must be a list."],
  ["spatial_join", "carry", "count", /^Choose what to bring over/, "What to bring over must be a list."],
  ["isochrone", "bands", 5, "Choose the travel times.", "The travel times must be a list of up to 4 whole numbers of minutes."],
] as const)("%s asks for its %s only where there are none, and says that a list is needed for %j", async (operation, setting, single, asks, needsList) => {
  const said = async (value: unknown) => {
    const params = { ...ACCEPTED[operation], name: "out", [setting]: value };
    return [settingsProblem(operation, params)?.message, (await refusal(operation, params))?.message];
  };
  for (const none of [undefined, null, []]) for (const message of await said(none)) expect(message, JSON.stringify(none)).toEqual(typeof asks === "string" ? asks : expect.stringMatching(asks));
  for (const wrong of [single, 7, { area: true }, false]) expect(await said(wrong), JSON.stringify(wrong)).toEqual([needsList, needsList]);
}, 60_000);

/** Every setting that names one table or one column, with what it needs to be asked. */
const SINGLE = OPERATIONS.flatMap(({ id, inputs, parameters }) => [
  ...inputs.filter(({ required }) => required).map(({ name }): [string, string, string, object] => [id, name, "Choose one table, by its name.", {}]),
  ...parameters.filter(({ type }) => type === "field").map(({ name }): [string, string, string, object] => [id, name, "Choose one column, by its name.", id === "hotspot" ? { value: "sum" } : {}]),
]);
it.each(SINGLE)("%s asks for its %s only where there is none, and says what a value of the wrong kind should be: %s", async (operation, setting, wrongKind, asked) => {
  const said = async (value: unknown) => {
    const params = { ...ACCEPTED[operation], ...asked, name: "out", [setting]: value };
    return [settingsProblem(operation, params), await refusal(operation, params)].map((one) => [one?.message, one?.extra]);
  };
  const missing = [expect.stringMatching(/^Choose (?!one )/), { parameter: setting }], wrong = [wrongKind, { parameter: setting }];
  for (const none of [undefined, null, "", []]) expect(await said(none), JSON.stringify(none)).toEqual([missing, missing]);
  for (const value of [7, 0, false, { name: "pts" }, ["pts", "areas"], [7]]) expect(await said(value), JSON.stringify(value)).toEqual([wrong, wrong]);
}, 60_000);

/** Choices that bring in parameters of their own. */
const CHOSEN: [string, Record<string, unknown>][] = [
  ["filter_by_location", { relation: "within_distance", distance: 50 }],
  ["hotspot", { value: "sum", field: "n" }],
  ...["not_equals", "greater_than", "less_than", "contains", "is_null", "is_not_null"].map((comparison): [string, Record<string, unknown>] => ["filter_rows", { comparison }]),
];
const EMPTY = ["", 0, false, [], null, undefined];
/** A value by itself where a list is meant, and in a list where one is. */
const reshaped = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? [value[0]] : [[value], [value, value]];
/** Refusals that the settings alone cannot give. */
const NEEDS_THE_TABLE = /has no column called|must be the name of a column|is already a column of/;

it.each([...TOOLS.map((operation): [string, Record<string, unknown>] => [operation, {}]), ...CHOSEN])(
  "takes every empty value in %s %j, and one in another shape, as its run takes it", async (operation, choice) => {
    const accepted: Record<string, unknown> = { ...ACCEPTED[operation], ...choice, name: "out" };
    expect(await refusal(operation, accepted)).toBeNull();
    const { inputs, parameters } = findOperation(operation), stricter: unknown[] = [], missed: unknown[] = [];
    const columns = Object.fromEntries(parameters.flatMap(({ name, ofInput }) => ofInput ? [[name, COLUMN[String(accepted[ofInput])]]] : []));
    for (const { name } of [...inputs, ...parameters]) for (const value of [...EMPTY, ...reshaped(accepted[name] ?? columns[name])]) {
      const params = { ...accepted, [name]: value };
      const run = await refusal(operation, params), alone = settingsProblem(operation, params);
      if (alone && !run) stricter.push([name, value, alone.message]);
      if (run && !alone && !NEEDS_THE_TABLE.test(run.message)) missed.push([name, value, run.message]);
    }
    expect({ stricter, missed }).toEqual({ stricter: [], missed: [] });
  }, 60_000);

/** Values that no setting takes, and tables that some inputs do not: one that
 * is not there, one without shapes, and one whose shapes are areas. */
const WRONG = [...EMPTY, "nowhere", -1, 1.5, 1e12, {}, ["nowhere"], [-1], [1, 2, 3, 4, 5], [{ aggregate: "nowhere" }], [{ aggregate: "sum" }], [{ aggregate: "sum", field: "nowhere" }], [{ aggregate: "sum", field: "town" }], ADDRESSES, AREAS];

it.each([...TOOLS.map((operation): [string, Record<string, unknown>] => [operation, {}]), ...CHOSEN])(
  "names the setting for a program wherever %s %j is refused for one", async (operation, choice) => {
    const accepted: Record<string, unknown> = { ...ACCEPTED[operation], ...choice, name: "out" };
    const { inputs, parameters } = findOperation(operation), others: unknown[] = [];
    let refused = 0;
    for (const { name } of [...inputs, ...parameters]) for (const value of [...WRONG, ...reshaped(accepted[name])]) {
      const run = await refusal(operation, { ...accepted, [name]: value });
      if (run === null) continue;
      refused += 1;
      // The text of a query is refused by what is wrong with it, not as a
      // setting, and another table by the column that it does not have.
      const said = String(run.extra.parameter), itsColumn = inputs.some((input) => input.name === name) && parameters.some((parameter) => parameter.name === said && parameter.ofInput === name);
      if (said !== name && !itsColumn && name !== "sql") others.push([name, value, said, run.message]);
    }
    expect(refused).toBeGreaterThan(0);
    expect(others).toEqual([]);
  }, 60_000);

it("leaves a setting alone that is no part of the question", () => {
  expect(settingsProblem("hotspot", { ...ACCEPTED.hotspot, name: "out", value: "count", field: "" })).toBeNull();
  expect(settingsProblem("filter_rows", { input: POINTS, field: "town", comparison: "is_null", name: "out" })).toBeNull();
});
