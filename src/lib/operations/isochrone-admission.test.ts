import { testAccountScope } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resetQueryInstance, withConnection } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { lit } from "@/lib/ingest/sql";
import { closeMetadataDb } from "@/lib/metadata/db";
import { getTableByName } from "@/lib/metadata/tables";
import { limits } from "@/lib/limits";
import { compileOperation } from "./compile";
import {
  ATTEMPTS_PER_ORIGIN,
  maxIsochroneOrigins,
} from "./compile-isochrone";

/**
 * Admission for the isochrone verb ('s API half): everything refusable
 * is refused before a job exists — before a single request is spent.
 */

let dir: string;

const POINTS = [
  "name,lon,lat",
  "a,13.4,52.5",
  "b,13.5,52.5",
  "c,13.6,52.5",
].join("\n");
/** A table already carrying one of the columns the verb writes. */
const COLLIDING = ["name,lon,lat,band_minutes", "a,13.4,52.5,9"].join("\n");
const NO_GEOMETRY = ["label,value", "a,1"].join("\n");

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-iso-admit-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  process.env.DEZFIL_ISOCHRONE_URL = "https://router.invalid/isochrone";
  closeMetadataDb();
  resetQueryInstance();
  await writeFile(path.join(dir, "points.csv"), `${POINTS}\n`);
  await ingestFile(testAccountScope(), path.join(dir, "points.csv"), "points.csv");
  await writeFile(path.join(dir, "colliding.csv"), `${COLLIDING}\n`);
  await ingestFile(testAccountScope(), path.join(dir, "colliding.csv"), "colliding.csv");
  await writeFile(path.join(dir, "plain.csv"), `${NO_GEOMETRY}\n`);
  await ingestFile(testAccountScope(), path.join(dir, "plain.csv"), "plain.csv");
});

afterEach(async () => {
  closeMetadataDb();
  resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  delete process.env.DEZFIL_ISOCHRONE_URL;
  delete process.env.DEZFIL_ISOCHRONE_PACE_MS;
  delete process.env.DEZFIL_ISOCHRONE_REQUEST_TIMEOUT_S;
  delete process.env.DEZFIL_OPERATION_TIMEOUT_S;
  await rm(dir, { recursive: true, force: true });
});

const compile = (parameters: Record<string, unknown>) =>
  compileOperation(testAccountScope(), "isochrone", parameters);

const good = {
  input: "points",
  travel_mode: "driving",
  bands: [5, 10],
  name: "reachable",
};

describe("the ordinary case, admitted", () => {
  it("prepares rather than compiling SQL, and answers the dry run itself", async () => {
    const compiled = await compile(good);
    expect(compiled.sql).toBe("");
    expect(typeof compiled.prepare).toBe("function");
    expect(compiled.bindings).toEqual({
      points: getTableByName("points")!.file,
    });
    // Origins × bands (the rule's count): three origins, two bands.
    expect(compiled.preview).toMatchObject({
      rowCount: 6,
      geometryType: "POLYGON",
    });
  });

  it("the input's own active geometry column never counts as a collision (K3)", async () => {
    // The CSV builder names its geometry column — the verb replaces it, so
    // its name colliding with the output's `geom` is the point, not a fault.
    await expect(compile(good)).resolves.toBeDefined();
  });
});

describe("admission refuses what it can know", () => {
  const refused = (parameters: Record<string, unknown>, pattern: RegExp) =>
    expect(compile(parameters)).rejects.toMatchObject({
      code: "invalid_request",
      message: expect.stringMatching(pattern),
    });

  it("an unknown input", () =>
    expect(compile({ ...good, input: "nope" })).rejects.toMatchObject({
      code: "not_found",
    }));

  it("an input with no geometry", () =>
    refused({ ...good, input: "plain" }, /^"plain" has no geometry, so there are no points to start from\. Choose a table of points, or turn addresses into points with Geocode addresses first\.$/));

  /** A table of one row, as the engine writes it. */
  const made = async (name: string, columns: string) => {
    const file = path.join(dir, `${name}.parquet`);
    await withConnection((conn) => conn.run(`COPY (SELECT 1 AS a, ${columns}) TO ${lit(file)} (FORMAT PARQUET)`));
    await ingestFile(testAccountScope(), file, `${name}.parquet`);
  };

  it.each([
    ["areas", "ST_Buffer(ST_Point(13.4, 52.5), 0.01) AS geom"],
    ["several points in one row", "ST_GeomFromText('MULTIPOINT (13.4 52.5, 13.5 52.5)') AS geom"],
  ])("an input of %s", async (_what, columns) => {
    await made("shapes", columns);
    await refused({ ...good, input: "shapes" }, /^The way starts at a single point, and "shapes" holds other shapes\. Make a point of each with Centroid first\.$/);
  });

  it("an input with a second geometry column", async () => {
    await made("pairs", "ST_Point(13.4, 52.5) AS geom, ST_Point(13.5, 52.5) AS entrance");
    await refused({ ...good, input: "pairs" }, /^"pairs" has 2 geometry columns, and the areas take the place of one\. Leave the others out with a SQL step first\.$/);
  });

  it("no travel times, too many, one that is no whole number, and one twice, in the words of the form", async () => {
    await refused({ ...good, bands: [] }, /^Choose the travel times\.$/);
    await refused({ ...good, bands: [1, 2, 3, 4, 5] }, /^Choose at most 4 travel times\.$/);
    await refused({ ...good, bands: [7.5] }, /^Each travel time is a whole number of minutes, 1 or more\. "7\.5" is not one\.$/);
    await refused({ ...good, bands: [-3] }, /^Each travel time is a whole number of minutes, 1 or more\. "-3" is not one\.$/);
    await refused({ ...good, bands: [10, 10] }, /^Each travel time is asked once\. 10 appears twice\.$/);
  });

  it("an unknown travel mode", () =>
    refused({ ...good, travel_mode: "teleport" }, /^The way to travel must be one of these: driving, walking, cycling\.$/));

  it("a generated column colliding case-insensitively", () =>
    refused({ ...good, input: "colliding" }, /band_minutes/));

  it("unconfigured is a coded refusal, and the verb still exists", async () => {
    delete process.env.DEZFIL_ISOCHRONE_URL;
    await expect(compile(good)).rejects.toMatchObject({
      code: "isochrone_unconfigured",
      // What an admin can change now: the setting, while no variable locks it.
      message: expect.stringContaining("An admin can set “Travel time”."),
    });
  });
});

describe("the bound is derived and counts origins (K9)", () => {
  it("refuses at one past the maximum, computed from the formula, and bands do not move it", async () => {
    // The oracle is K9's formula stated here, not the production function:
    // floor((operation budget − query timeout) / (max(pace, deadline) × 2)).
    process.env.DEZFIL_ISOCHRONE_PACE_MS = "1000";
    process.env.DEZFIL_ISOCHRONE_REQUEST_TIMEOUT_S = "20";
    process.env.DEZFIL_OPERATION_TIMEOUT_S = "600";
    const expected = Math.floor(
      (600_000 - limits.queryTimeoutMs) /
        (Math.max(1000, 20_000) * ATTEMPTS_PER_ORIGIN),
    );
    expect(maxIsochroneOrigins()).toBe(expected);
    // Three origins is inside any sane bound; shrink the budget until the bound is exactly two, so
    // the three-row fixture is one past it. available = bound × perOrigin + queryTimeout ⇒ bound 2
    // needs 2 × 40s + queryTimeout of budget.
    process.env.DEZFIL_OPERATION_TIMEOUT_S = String(
      Math.ceil((2 * 40_000 + limits.queryTimeoutMs) / 1000),
    );
    expect(maxIsochroneOrigins()).toBe(2);
    await expect(compile(good)).rejects.toMatchObject({
      code: "invalid_request",
      message: '"points" has 3 rows, and one run takes at most 2: each row can need a request, and the run has to end in time. Filter the table first. ' +
        'With a provider of your own, it takes more once "Travel-time pace" and "Travel-time request limit" are lower. ' +
        `Change DEZFIL_OPERATION_TIMEOUT_S and restart to change "Time limit per run".`,
    });
    // Where a run has no time for a single request, fewer rows are no help.
    process.env.DEZFIL_OPERATION_TIMEOUT_S = "90";
    expect(maxIsochroneOrigins()).toBe(0);
    await writeFile(path.join(dir, "one.csv"), "name,lon,lat\na,13.4,52.5\n");
    await ingestFile(testAccountScope(), path.join(dir, "one.csv"), "one.csv");
    await expect(compile({ ...good, input: "one" })).rejects.toMatchObject({
      code: "invalid_request",
      message: '"one" has 1 row, and a run has no time for a single one: each row can need a request, and the run has to end in time. ' +
        'With a provider of your own, it takes more once "Travel-time pace" and "Travel-time request limit" are lower. ' +
        `Change DEZFIL_OPERATION_TIMEOUT_S and restart to change "Time limit per run".`,
    });
    process.env.DEZFIL_OPERATION_TIMEOUT_S = String(Math.ceil((2 * 40_000 + limits.queryTimeoutMs) / 1000));
    // Doubling the bands changes nothing: they travel together (K9).
    await expect(
      compile({ ...good, bands: [5, 10, 15, 20] }),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/one run takes at most 2:/),
    });
    // And at exactly the maximum, admission accepts.
    process.env.DEZFIL_OPERATION_TIMEOUT_S = String(
      Math.ceil((3 * 40_000 + limits.queryTimeoutMs) / 1000),
    );
    expect(maxIsochroneOrigins()).toBe(3);
    await expect(compile(good)).resolves.toBeDefined();
  });
});
