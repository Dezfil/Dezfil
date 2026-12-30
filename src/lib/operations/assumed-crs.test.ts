import { testAccountScope, testAccountRequest } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { getJob } from "@/lib/metadata/jobs";
import { getTableByName, updateTableData } from "@/lib/metadata/tables";
import { shapeWork } from "./assumed-crs";
import { compileOperation } from "./compile";
import { jobView } from "./job-view";
import { startRun } from "./run";
import { laneSettled, resetLane } from "./lane";
import { transverseMercatorAt } from "./measurement";
import { POST as runOperation } from "@/app/api/operations/run/route";

/**
 * The crs-assumed gate.
 *
 * The flag has existed since import and has had **no consumer in the query
 * path**: a table whose coordinate columns were never really longitude and
 * latitude is otherwise indistinguishable to an operation from a declared
 * source. It renders somewhere, which usually looks fine, and a metric
 * operation measures it and answers in metres with a straight face.
 *
 * **It is a warning, not a refusal** (G1). A CSV with longitude and latitude
 * columns — the commonest import in this product — is *always* assumed, so
 * refusing would block the core loop for every uploaded file to prevent a
 * rarer mistake.
 */

let dir: string;

beforeEach(async () => {
  resetLane();
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
  resetQueryInstance();
  const file = path.join(dir, "guessed.csv");
  await writeFile(file, "name,lon,lat\nalex,13.405,52.52\n");
  await ingestFile(testAccountScope(), file, "guessed.csv");
});

afterEach(async () => {
  resetLane();
  closeMetadataDb();
  resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const post = (body: unknown) =>
  new Request("http://test/api/operations/run", {
    method: "POST",
    body: JSON.stringify(body),
  });

/** A CSV's coordinate columns are always an assumption — that is the point. */
const buffer = (name: string) => ({
  operation: "buffer",
  parameters: { input: "guessed", distance: 500, name },
});

const ASSUMED = "“guessed” came without a coordinate system, so WGS 84 was assumed.";
const MEASUREMENTS = `Measurements may be off. ${ASSUMED}`;
const POSITIONS = `Positions may be off. ${ASSUMED}`;

describe("said before the run", () => {
  it("reports the assumption on the dry run", async () => {
    const response = await runOperation(testAccountRequest(post({ ...buffer("x"), dryRun: true })));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { warnings?: string[] };
    expect(body.warnings).toEqual([MEASUREMENTS]);
  }, 60_000);

  it("reports it on the answer that accepts the run, and still accepts it", async () => {
    const job = await startRun(testAccountScope(), buffer("accepted_out"));
    // Accepted, not refused: G1's whole ruling.
    expect(["queued", "running"]).toContain(job.state);
    // The check's own sentence, word for word.
    expect(jobView(job).warnings).toEqual([MEASUREMENTS]);
    await laneSettled();
    expect(getJob(job.id)!.state).toBe("succeeded");
  }, 60_000);
});

describe("the parameters decide what may be off", () => {
  const mask = { input: "guessed", mask: "guessed" };
  beforeEach(async () => {
    const ring = [[13.4, 52.5], [13.5, 52.5], [13.5, 52.6], [13.4, 52.5]];
    const zone = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
    const file = path.join(dir, "zones.geojson");
    await writeFile(file, JSON.stringify({ type: "FeatureCollection", features: [zone] }));
    await ingestFile(testAccountScope(), file, "zones.geojson");
  });

  it.each([
    ["simplify", { input: "zones", tolerance: 5 }],
    ["cluster_by_distance", { input: "guessed", distance: 5 }],
    ["nearest_join", { left: "guessed", right: "guessed" }],
    ["filter_by_location", { ...mask, relation: "within_distance", distance: 5 }],
    ["filter_by_location", { ...mask, relation: "intersects" }],
    ["measure_columns", { input: "guessed", measures: ["length"] }],
    ["measure_columns", { input: "guessed", measures: ["area", "x"] }],
    ["measure_columns", { input: "guessed", measures: ["x", "y"] }],
    ["clip", { input: "guessed", clip: "zones" }],
    ["join_by_key", { left: "guessed", right: "guessed", left_key: "name", right_key: "name" }],
  ])("%s with %j is said to measure exactly when a measurement is made", async (operation, parameters) => {
    const { measurement } = await compileOperation(testAccountScope(), operation, parameters, { requireName: false });
    expect(shapeWork(operation, parameters) === "measures").toBe(Object.keys(measurement?.crs ?? {}).length > 0);
  }, 60_000);

  it.each([
    ["measure_columns", { input: "guessed", measures: ["x", "y"], name: "coordinates_out" }],
    ["filter_by_location", { input: "guessed", mask: "zones", relation: "intersects", name: "met_out" }],
    ["spatial_join", { left: "zones", right: "guessed", carry: [{ aggregate: "count" }], name: "joined_out" }],
    ["clip", { input: "guessed", clip: "zones", name: "clipped_out" }],
    ["difference", { input: "guessed", erase: "zones", name: "erased_out" }],
    ["dissolve", { input: "guessed", name: "dissolved_out" }],
    ["centroid", { input: "guessed", name: "centers_out" }],
    ["convex_hull", { input: "guessed", name: "hull_out" }],
    ["h3_cell", { input: "guessed", resolution: 8, name: "cells_out" }],
  ])("%s speaks of positions in the check and in the run, where it measures nothing", async (operation, parameters) => {
    const response = await runOperation(testAccountRequest(post({ operation, parameters, dryRun: true })));
    const { warnings } = (await response.json()) as { warnings?: string[] };
    expect(warnings).toEqual([POSITIONS]);
    const job = await startRun(testAccountScope(), { operation, parameters });
    expect(jobView(job).warnings).toEqual(warnings);
    await laneSettled();
    // Said, and not recorded: only a measurement keeps a record of it.
    expect(getTableByName(String(parameters.name))!.sourceParams?.assumedCrs).toBeUndefined();
  }, 60_000);

  it.each([
    ["join_by_key", { left: "guessed", right: "guessed", left_key: "name", right_key: "name" }],
    ["filter_rows", { input: "guessed", field: "name", comparison: "equals", value: "alex" }],
    ["group_summarize", { input: "guessed", group_by: ["name"], aggregates: [{ aggregate: "count" }] }],
    ["sql_step", { sql: "SELECT * FROM guessed" }],
  ])("%s, which does not touch the shapes, warns of nothing", async (operation, parameters) => {
    const response = await runOperation(testAccountRequest(post({ operation, parameters, dryRun: true })));
    const body = (await response.json()) as { dryRun?: unknown; warnings?: string[] };
    expect(body.dryRun).toBeDefined();
    expect(body.warnings).toBeUndefined();
  }, 60_000);
});

describe("recorded on the output", () => {
  it("records the assumption AND the measurement CRS, not one of the two", async () => {
    const job = await startRun(testAccountScope(), buffer("recorded_out"));
    await laneSettled();
    expect(getJob(job.id)!.state).toBe("succeeded");

    const measurement = getTableByName("recorded_out")!.sourceParams
      ?.measurement as { crs?: Record<string, string>; assumedCrs?: string[] };
    // A conjunctive claim, so both halves are asserted: a record naming the
    // CRS but not the assumption would let a guessed measurement read as a
    // declared one.
    expect(measurement?.crs?.distance).toBe(transverseMercatorAt(13.405));
    expect(measurement?.assumedCrs).toEqual(["guessed"]);
  }, 60_000);
});

describe("absent for a declared input", () => {
  it("says nothing when the coordinate system was declared", async () => {
    // The flag must not be decoration that is always on: a table whose CRS was
    // declared carries no assumption, and its measurement says so.
    const table = getTableByName("guessed")!;
    updateTableData(
      { name: table.name, id: table.id },
      {
        file: table.file,
        geometryColumn: table.geometryColumn,
        geometryType: table.geometryType,
        crsAssumed: false,
        headerSuspect: false,
        rowCount: table.rowCount,
        importedAt: table.importedAt ?? new Date().toISOString(),
      },
    );

    const job = await startRun(testAccountScope(), buffer("declared_out"));
    expect(jobView(job).warnings).toBeUndefined();
    await laneSettled();

    const measurement = getTableByName("declared_out")!.sourceParams
      ?.measurement as { assumedCrs?: string[] };
    expect(measurement?.assumedCrs).toEqual([]);
  }, 60_000);
});
