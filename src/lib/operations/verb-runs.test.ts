import { testAccountScope, testAccountRequest } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { executeQuery } from "@/lib/query/execute";
import { getJob, listJobs } from "@/lib/metadata/jobs";
import { getTableByName } from "@/lib/metadata/tables";
import { startRun } from "./run";
import { laneSettled, resetLane } from "./lane";
import { compileOperation } from "./compile";
import { filterRowsSql } from "./table-verbs";
import { dryRun } from "./materialize";
import { GROUND_METRES_MAX } from "./catalog";
import { splitEngineWords } from "@/lib/query/engine-words";
import { POST as runRoute } from "@/app/api/operations/run/route";

/**
 * Every verb this spec adds, run end to end.
 *
 * **Against real data, through the real lane**, because a generator's SQL text
 * proves the shape of a query and nothing about what the engine does with it —
 * and the row count each verb *promises* is a promise about the engine's
 * answer, not about the string.
 *
 * The fixtures are built so a wrong answer differs: two overlapping shapes, so
 * a clip that multiplied rows would show it; groups of unequal size, so a
 * dissolve's count cannot be right by coincidence; and a point outside every
 * polygon, so a location filter that kept everything would fail.
 */

let dir: string;

/** Four points, two inside the west square, one inside the east square, one
 * outside both. */
const POINTS = [
  { name: "a", lon: 0.2, lat: 0.2, kind: "west", weight: 1 },
  { name: "b", lon: 0.4, lat: 0.4, kind: "west", weight: 2 },
  { name: "c", lon: 2.2, lat: 0.2, kind: "east", weight: 4 },
  // Outside every polygon, and **near** the rest: a measured verb over data
  // too wide for one projection is refused now that the extent is the
  // dataset's, and this fixture is about the verbs.
  { name: "d", lon: 5.0, lat: 0.9, kind: "far", weight: 8 },
];

/** Two squares, overlapping in x from 1.5 to 2.5 — so a clip against "the
 * whole of" them cannot be confused with a clip against each. */
const SQUARES = [
  { name: "west", wkt: "POLYGON((0 0, 2.5 0, 2.5 1, 0 1, 0 0))", zone: "w" },
  { name: "east", wkt: "POLYGON((1.5 0, 4 0, 4 1, 1.5 1, 1.5 0))", zone: "e" },
];

beforeEach(async () => {
  resetLane();
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-verbs-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
  resetQueryInstance();

  // **A CSV, deliberately, against GeoJSON polygons below.** This suite used
  // GeoJSON points while stood, because the engine refused every spatial
  // predicate between geometry the CSV path built and geometry GDAL read. The
  // repair is what lets the natural fixture come back, and the verbs are
  // exercised across the seam rather than around it.
  const points = path.join(dir, "points.csv");
  await writeFile(
    points,
    `name,lon,lat,kind,weight\n${POINTS.map(
      (p) => `${p.name},${p.lon},${p.lat},${p.kind},${p.weight}`,
    ).join("\n")}\n`,
  );
  await ingestFile(testAccountScope(), points, "points.csv");

  const squares = path.join(dir, "squares.geojson");
  await writeFile(
    squares,
    JSON.stringify({
      type: "FeatureCollection",
      features: SQUARES.map((s) => ({
        type: "Feature",
        properties: { name: s.name, zone: s.zone },
        geometry: wktToGeoJson(s.wkt),
      })),
    }),
  );
  await ingestFile(testAccountScope(), squares, "squares.geojson");

  // A second polygon table on the same side of the CRS seam as `squares` (a
  // derived table and an imported one cannot be joined), for the two-input
  // overlay verbs. **Two strips, and the west square crosses both.** With one
  // clip feature a whole-mask clip and a forbidden feature-by-feature one give
  // the same row count, so the fixture could not tell them apart — found at
  // the cross-model review, and this is what makes the rule's assertion
  // able to fail.
  const strip = path.join(dir, "strip.geojson");
  await writeFile(
    strip,
    JSON.stringify({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { name: "strip_a" },
          geometry: wktToGeoJson("POLYGON((0.1 0, 0.6 0, 0.6 1, 0.1 1, 0.1 0))"),
        },
        {
          type: "Feature",
          properties: { name: "strip_b" },
          geometry: wktToGeoJson("POLYGON((1 0, 2 0, 2 1, 1 1, 1 0))"),
        },
      ],
    }),
  );
  await ingestFile(testAccountScope(), strip, "strip.geojson");

  const keys = path.join(dir, "keys.csv");
  await writeFile(keys, "kind,label\nwest,Western\neast,Eastern\n");
  await ingestFile(testAccountScope(), keys, "keys.csv");
});

afterEach(async () => {
  resetLane();
  closeMetadataDb();
  resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

function wktToGeoJson(wkt: string): { type: string; coordinates: number[][][] } {
  const ring = wkt
    .replace(/^POLYGON\(\(/, "")
    .replace(/\)\)$/, "")
    .split(", ")
    .map((pair) => pair.split(" ").map(Number));
  return { type: "Polygon", coordinates: [ring] };
}

async function run(operation: string, parameters: Record<string, unknown>) {
  const job = await startRun(testAccountScope(), { operation, parameters });
  await laneSettled();
  return getJob(job.id)!;
}

const rowsOf = async (table: string) =>
  (await executeQuery(testAccountScope(), `SELECT * FROM ${table}`)).preview;

/** The table's column names, sorted — for exact-schema assertions. */
const columnsOfTable = async (table: string) =>
  (await executeQuery(testAccountScope(), `SELECT * FROM ${table} LIMIT 0`)).columns
    .map((c) => c.name)
    .sort();

describe("every verb runs, and produces what it promises", () => {
  it("centroid: one point per feature", async () => {
    const job = await run("centroid", { input: "squares", name: "centres" });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const table = getTableByName("centres")!;
    expect(table.rowCount).toBe(SQUARES.length);
    expect(table.geometryType).toMatch(/POINT/i);
  }, 60_000);

  it("convex hull: one hull per group, with the count it wrapped", async () => {
    const job = await run("convex_hull", {
      input: "points",
      group_by: ["kind"],
      name: "hulls",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    // Three kinds among four points — so a per-group hull is three rows, and a
    // single hull over everything would be one.
    const hulls = getTableByName("hulls")!;
    expect(hulls.rowCount).toBe(3);
    // **The class the catalog promises, and it promises `probed` here**: a
    // hull of one point is a point, so this fixture registers a mixed class
    // and the catalog says so rather than claiming polygon.
    expect(hulls.geometryType).not.toBeNull();
    const rows = await rowsOf("hulls");
    const west = rows.find((r) => r.kind === "west")!;
    expect(Number(west.feature_count)).toBe(2);
  }, 60_000);

  it("simplify: the same features, fewer vertices", async () => {
    const job = await run("simplify", {
      input: "squares",
      tolerance: 1000,
      name: "coarse",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const coarse = getTableByName("coarse")!;
    expect(coarse.rowCount).toBe(SQUARES.length);
    expect(coarse.geometryType).toMatch(/POLYGON/i);
  }, 60_000);

  it("simplify: a geometry simplified to nothing drops its feature", async () => {
    // A house-sized square among the degree-sized ones: at a 1 km tolerance
    // it simplifies to nothing and is dropped; the big ones keep their
    // simplified shape and unchanged attributes.
    const mixed = path.join(dir, "mixed.geojson");
    await writeFile(
      mixed,
      JSON.stringify({
        type: "FeatureCollection",
        features: [
          ...SQUARES.map((s) => ({
            type: "Feature",
            properties: { name: s.name, zone: s.zone },
            geometry: wktToGeoJson(s.wkt),
          })),
          {
            type: "Feature",
            properties: { name: "tiny", zone: "t" },
            geometry: wktToGeoJson(
              "POLYGON((0 0, 0.001 0, 0.001 0.001, 0 0.001, 0 0))",
            ),
          },
        ],
      }),
    );
    await ingestFile(testAccountScope(), mixed, "mixed.geojson");
    const job = await run("simplify", {
      input: "mixed",
      tolerance: 1000,
      name: "survivors",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const survivors = await rowsOf("survivors");
    expect(survivors.map((r) => r.name).sort()).toEqual(["east", "west"]);
    expect(await columnsOfTable("survivors")).toEqual(
      (await columnsOfTable("mixed")).sort(),
    );
  }, 60_000);

  it("simplify: an absurd tolerance says zero at the dry run, then writes zero", async () => {
    // The silent case the browser round found: a blank layer
    // asserting the full count. Now the dry run reports what will survive
    // **before** anything is written, and the output holds what it says.
    const compiled = await compileOperation(testAccountScope(),
      "simplify",
      { input: "squares", tolerance: 1_000_000 },
      { requireName: false },
    );
    expect((await dryRun(testAccountScope(), compiled.sql)).rowCount).toBe(0);

    const job = await run("simplify", {
      input: "squares",
      tolerance: 1_000_000,
      name: "gone",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    expect(getTableByName("gone")!.rowCount).toBe(0);
  }, 60_000);

  it("dissolve: one shape per group, carrying how many it merged", async () => {
    const job = await run("dissolve", {
      input: "points",
      group_by: ["kind"],
      name: "merged",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const merged = getTableByName("merged")!;
    expect(merged.rowCount).toBe(3);
    expect(merged.geometryType).not.toBeNull();
    const rows = await rowsOf("merged");
    expect(Number(rows.find((r) => r.kind === "west")!.feature_count)).toBe(2);
    expect(Number(rows.find((r) => r.kind === "far")!.feature_count)).toBe(1);
  }, 60_000);

  it("group & summarize: one row per group, and no geometry", async () => {
    const job = await run("group_summarize", {
      input: "points",
      group_by: ["kind"],
      aggregates: [{ aggregate: "count" }, { aggregate: "sum", field: "weight" }],
      name: "summary",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const table = getTableByName("summary")!;
    expect(table.rowCount).toBe(3);
    // A result with no geometry is a dataset, not a failure.
    expect(table.geometryColumn).toBeNull();
    const rows = await rowsOf("summary");
    expect(Number(rows.find((r) => r.kind === "west")!.sum_weight)).toBe(3);
  }, 60_000);

  it("filter rows: the rows that match, and only those", async () => {
    const job = await run("filter_rows", {
      input: "points",
      field: "kind",
      comparison: "equals",
      value: "west",
      name: "westerly",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const westerly = getTableByName("westerly")!;
    expect(westerly.rowCount).toBe(2);
    expect(westerly.geometryType).toMatch(/POINT/i);
  }, 60_000);

  it("join by key: one row per left row, with the match count", async () => {
    const job = await run("join_by_key", {
      left: "points",
      right: "keys",
      left_key: "kind",
      right_key: "kind",
      carry: ["label"],
      name: "labelled",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    // Four points in, four rows out — including the one whose kind matches
    // nothing, which keeps its own values.
    const labelled = getTableByName("labelled")!;
    expect(labelled.rowCount).toBe(POINTS.length);
    expect(labelled.geometryType).toMatch(/POINT/i);
    const rows = await rowsOf("labelled");
    expect(rows.find((r) => r.name === "a")!.label).toBe("Western");
    expect(rows.find((r) => r.name === "d")!.label).toBeNull();
  }, 60_000);

  it("clip: one row per surviving feature, not one per overlap", async () => {
    const job = await run("clip", {
      input: "squares",
      clip: "strip",
      name: "clipped",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    // The west square crosses **both** clip features, and comes back once. A
    // feature-by-feature intersection would have given it two rows — which is
    // what makes this count able to fail.
    expect(getTableByName("clipped")!.rowCount).toBe(2);
    const clipped = await rowsOf("clipped");
    expect(clipped.filter((r) => r.name === "west")).toHaveLength(1);
    // **The input's schema, exactly**: the input's attributes plus its
    // geometry column, and no operation-owned working column — the shape
    // that leaked `__dezfil_clipped` into the workspace, exports and carry
    // pickers. Values ride through unchanged.
    expect(await columnsOfTable("clipped")).toEqual(
      (await columnsOfTable("squares")).sort(),
    );
    expect(clipped.find((r) => r.name === "west")!.zone).toBe("w");
  }, 60_000);

  it("difference: what is left outside, and nothing that is empty", async () => {
    const job = await run("difference", {
      input: "squares",
      erase: "strip",
      name: "remaining",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const remaining = getTableByName("remaining")!;
    expect(remaining.rowCount).toBe(2);
    expect(remaining.geometryType).toMatch(/POLYGON/i);
    // The same exact-schema promise as the clip.
    expect(await columnsOfTable("remaining")).toEqual(
      (await columnsOfTable("squares")).sort(),
    );
    expect((await rowsOf("remaining")).find((r) => r.name === "east")!.zone).toBe("e");
  }, 60_000);

  it("clip and difference: a user's own internal-prefix column is theirs", async () => {
    // No column name is reserved (spec): the computed geometry replaces
    // the input's under its own name, so an input that happens to carry
    // `__dezfil_clipped` keeps it, value intact — the withdrawn
    // alternative refused such inputs at admission for no reason.
    const theirs = path.join(dir, "theirs.geojson");
    await writeFile(
      theirs,
      JSON.stringify({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { name: "mine", __dezfil_clipped: 7 },
            geometry: wktToGeoJson("POLYGON((0 0, 2.5 0, 2.5 1, 0 1, 0 0))"),
          },
        ],
      }),
    );
    await ingestFile(testAccountScope(), theirs, "theirs.geojson");
    expect(await columnsOfTable("theirs")).toContain("__dezfil_clipped");

    for (const [operation, key, name] of [
      ["clip", "clip", "theirs_clipped"],
      ["difference", "erase", "theirs_remaining"],
    ] as const) {
      const job = await run(operation, { input: "theirs", [key]: "strip", name });
      expect(job.state, job.errorMessage ?? "").toBe("succeeded");
      expect(await columnsOfTable(name)).toEqual(
        (await columnsOfTable("theirs")).sort(),
      );
      const rows = await rowsOf(name);
      expect(rows).toHaveLength(1);
      expect(Number(rows[0].__dezfil_clipped)).toBe(7);
    }
  }, 60_000);

  it("union: three pieces, each saying where it came from", async () => {
    const job = await run("union", {
      left: "squares",
      right: "strip",
      name: "overlaid",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const rows = await rowsOf("overlaid");
    // Shared, left-only and right-only — and every piece names its source
    // (ruling G2). The strip lies inside the squares' union, so its
    // right-only piece is empty and dropped: two pieces, both named.
    const sources = rows.map((r) => String(r.source)).sort();
    expect(sources).toEqual(["both", "left"]);
  }, 60_000);

  it("nearest join: one row per left feature, including the far one", async () => {
    const job = await run("nearest_join", {
      left: "points",
      right: "squares",
      // `zone`, not `name`: both tables have a `name` column, and carrying it
      // is refused rather than silently renamed — asserted below.
      carry: ["zone"],
      name: "nearest",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    const nearest = getTableByName("nearest")!;
    expect(nearest.rowCount).toBe(POINTS.length);
    expect(nearest.geometryType).toMatch(/POINT/i);
    const rows = await rowsOf("nearest");
    // The distance is reported, so a reader can see how near the nearest was.
    expect(Number(rows.find((r) => r.name === "a")!.nearest_distance_m)).toBe(0);
    expect(
      Number(rows.find((r) => r.name === "d")!.nearest_distance_m),
    ).toBeGreaterThan(0);
  }, 60_000);

  it("filter by location: kept once, however many it is near", async () => {
    const job = await run("filter_by_location", {
      input: "points",
      mask: "squares",
      relation: "within",
      name: "inside",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    // Three of the four points are inside a square; the far one is not. The
    // point at 2.2 is inside **both** squares and is kept once.
    const inside = getTableByName("inside")!;
    expect(inside.rowCount).toBe(3);
    expect(inside.geometryType).toMatch(/POINT/i);
  }, 60_000);

  it("filter by location: any relationship can be negated", async () => {
    // **Negation is a flag on the relationship, not a relationship of its
    // own.** `disjoint` only negates intersection; not-within is a different
    // question, and a point on a boundary is neither within a polygon nor
    // disjoint from it. Found at the cross-model review.
    const job = await run("filter_by_location", {
      input: "points",
      mask: "squares",
      relation: "within",
      negate: true,
      name: "outside",
    });
    expect(job.state, job.errorMessage ?? "").toBe("succeeded");
    expect(getTableByName("outside")!.rowCount).toBe(1);
  }, 60_000);
});

describe("Filter rows, on a column of numbers that became text", () => {
  const load = async (values: string[]) => {
    const file = path.join(dir, "stellen.csv");
    await writeFile(file, `id,anzahl,tag\n${values.map((value, i) => `${i},${value},k. A.`).join("\n")}\n`);
    return (await ingestFile(testAccountScope(), file, "stellen.csv")).name;
  };
  const kept = async (name: string) => (await executeQuery(testAccountScope(), `SELECT anzahl FROM ${name} ORDER BY id`)).preview.map((row) => String(Object.values(row)[0]));

  it("names the word that is none, and keeps no rows by their letters", async () => {
    const input = await load(["1000", "99", "20", "defekt", "300"]);
    const job = await run("filter_rows", { input, field: "anzahl", comparison: "greater_than", value: "150", name: "viel" });
    expect(job.state).toBe("failed");
    expect(job.errorMessage).toMatch(/^Filter rows could not run on this data\. “defekt” cannot be read as a number\./);
    expect(getTableByName("viel")).toBeNull();
  }, 60_000);

  it("compares numbers that stand as texts as numbers, and leaves the empty ones out", async () => {
    // A whole column in quotes beside a text stays one of texts here.
    const input = await load(["1000", "99", "20", "", "300"]);
    await run("sql_step", { sql: `SELECT id, CAST(anzahl AS VARCHAR) AS anzahl FROM ${input}`, name: "texte" });
    expect((await run("filter_rows", { input: "texte", field: "anzahl", comparison: "greater_than", value: "150", name: "viel" })).state).toBe("succeeded");
    expect(await kept("viel")).toEqual(["1000", "300"]);
    expect((await run("filter_rows", { input: "texte", field: "anzahl", comparison: "less_than", value: "150", name: "wenig" })).state).toBe("succeeded");
    expect(await kept("wenig")).toEqual(["99", "20"]);
  }, 60_000);

  it("compares days that stand as texts as days, and words still by their letters", async () => {
    await run("sql_step", { sql: "SELECT * FROM (VALUES (1, '2026-01-05', 'Zoo'), (2, '2025-12-31', 'Mitte'), (3, NULL, 'Dahlem')) v(id, anzahl, ort)", name: "tage" });
    expect((await run("filter_rows", { input: "tage", field: "anzahl", comparison: "greater_than", value: "2026-01-01", name: "neu" })).state).toBe("succeeded");
    expect(await kept("neu")).toEqual(["2026-01-05"]);
    expect((await run("filter_rows", { input: "tage", field: "ort", comparison: "greater_than", value: "M", name: "hinten" })).state).toBe("succeeded");
    expect(getTableByName("hinten")!.rowCount).toBe(2);
  }, 60_000);

  it("reads a day as people write it, and names one in the column that is none", async () => {
    await run("sql_step", { sql: "SELECT * FROM (VALUES (1, '2026-01-05'), (2, '2025-12-31')) v(id, anzahl)", name: "tage" });
    for (const [value, name] of [["01.01.2026", "punkte"], ["1 Jan 2026", "worte"]]) {
      expect((await run("filter_rows", { input: "tage", field: "anzahl", comparison: "greater_than", value, name })).state).toBe("succeeded");
      expect(await kept(name)).toEqual(["2026-01-05"]);
    }
    await run("sql_step", { sql: "SELECT * FROM tage UNION ALL SELECT 3, 'unbekannt'", name: "mehr" });
    const job = await run("filter_rows", { input: "mehr", field: "anzahl", comparison: "less_than", value: "2026-01-01", name: "alt" });
    expect([job.state, job.errorMessage]).toEqual(["failed", expect.stringMatching(/^Filter rows could not run on this data\. “unbekannt” cannot be read as a date and time\./)]);
  }, 60_000);

  it("refuses a number it cannot read before anything runs, and takes nan for no number", async () => {
    await run("sql_step", { sql: "SELECT * FROM (VALUES (1, '1000'), (2, '20'), (3, 'nan')) v(id, anzahl)", name: "zahlen" });
    for (const value of ["1,000", "1.000.000", "1'000", "01/02/2026", "2026-1", "1.2.3"])
      await expect(startRun(testAccountScope(), { operation: "filter_rows", parameters: { input: "zahlen", field: "anzahl", comparison: "greater_than", value, name: "viel" } }))
        .rejects.toMatchObject({ code: "invalid_request", message: `"${value}" cannot be read as one number or one day. Write a number like 1000.5, and a day like 2026-12-31.` });
    expect((await run("filter_rows", { input: "zahlen", field: "anzahl", comparison: "greater_than", value: "150", name: "viel" })).state).toBe("succeeded");
    expect(await kept("viel")).toEqual(["1000"]);
  }, 60_000);

  it("is done with a value of any length at once", () => {
    const started = performance.now();
    for (const value of [`${" ".repeat(20_000)}${"1".repeat(20_000)}x`, `${"1".repeat(50_000)}x`, `${"1 ".repeat(20_000)}x`, `${"1 Jan ".repeat(10_000)}`])
      expect(filterRowsSql({ name: "t" } as never, "a", "greater_than", value, "VARCHAR")).not.toContain("CAST");
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe("a failure speaks the product's language", () => {
  // A numeric comparison over a text column passes admission — the field
  // exists, the comparison is offered, the value is a number — and fails in
  // the engine: the leak class *"Conversion Error: Could not convert
  // string 'Mitte' to DOUBLE"*. The pinned build
  // refuses this seed at bind time, so the kept diagnosis is the binder's;
  // the SQL-step case below exercises a true conversion error and keeps it.
  const seeded = {
    input: "points",
    field: "name",
    comparison: "greater_than",
    value: 5,
  };

  // A string value against the numeric weight column reaches the engine and
  // fails converting the *value* — the diagnosis names 'abc', so retention
  // of the concrete user value is assertable.
  const seededValue = {
    input: "points",
    field: "weight",
    comparison: "equals",
    value: "abc",
  };

  const ABC = "Filter rows could not run on this data. “abc” cannot be read as a whole number. If you typed it, write a value of the kind the column holds. If it is in the data, leave its rows out in a step before this one, or choose another column.";
  /** The tool's own sentences, and the engine's words that follow them. */
  const parts = (message: string | null | undefined) => {
    const { lead, engine } = splitEngineWords(message ?? "");
    return { lead: lead.trim(), engine };
  };

  it("a generated verb's run says what is wrong and what helps, before the engine's words", async () => {
    const job = await run("filter_rows", { ...seeded, name: "broken" });
    expect(job.state).toBe("failed");
    expect(job.errorCode).toBe("sql_error");
    const { lead, engine } = parts(job.errorMessage);
    expect(lead).toMatch(/^Filter rows could not run on this data\. .*If you typed it, .*or choose another column\.$/);
    expect(engine).toMatch(/compare values|cast/i);
    // No statement text anywhere: nobody wrote one.
    expect(job.errorMessage).not.toMatch(/SELECT/);
  }, 60_000);

  it("the concrete user value in the engine's diagnosis survives the curation", async () => {
    const job = await run("filter_rows", { ...seededValue, name: "broken2" });
    expect(job.state).toBe("failed");
    expect(job.errorCode).toBe("sql_error");
    expect(parts(job.errorMessage)).toEqual({ lead: ABC, engine: expect.stringContaining("'abc'") });
  }, 60_000);

  it("the dry run takes the same voice through the public route, and mints no job", async () => {
    // Through the route, not the boundary directly: the
    // route is what forwards the operation identity, and a test that hands
    // it over itself would stay green with the wiring broken.
    const response = await runRoute(
      testAccountRequest(new Request("http://localhost/api/operations/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operation: "filter_rows",
          parameters: seededValue,
          dryRun: true,
        }),
      })),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("sql_error");
    expect(parts(body.error.message)).toEqual({ lead: ABC, engine: expect.stringContaining("'abc'") });
    expect(listJobs()).toHaveLength(0);
  }, 60_000);

  it("the SQL step keeps the engine's diagnostic — that SQL is the user's", async () => {
    const job = await run("sql_step", {
      sql: "SELECT CAST(name AS DOUBLE) AS n FROM points",
      name: "cast_broken",
    });
    expect(job.state).toBe("failed");
    expect(job.errorCode).toBe("sql_error");
    // The workspace's form: the class prefix is the cure here, not jargon.
    expect(job.errorMessage).toMatch(/Conversion Error/i);
    expect(job.errorMessage).not.toContain("could not run on this data");
  }, 60_000);

  it("the SQL step's dry run keeps the diagnostic too, through the route", async () => {
    // A bind-time failure, deliberately: the runtime cast seed survives a
    // dry run because counting rows prunes the failing column away.
    const response = await runRoute(
      testAccountRequest(new Request("http://localhost/api/operations/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          operation: "sql_step",
          parameters: { sql: "SELECT name > 5 AS broken FROM points" },
          dryRun: true,
        }),
      })),
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe("sql_error");
    // The workspace's form, class prefix and all — never the voice.
    expect(body.error.message).toMatch(/Binder Error/i);
    expect(body.error.message).not.toContain("could not run on this data");
    expect(listJobs()).toHaveLength(0);
  }, 60_000);

  it("an out-of-memory run keeps the boundary's code, never the voice", async () => {
    // The bypass sits above the voice split, so an engine OOM must reach the
    // memory boundary's own coded answer whatever the operation was. Seeded
    // exactly as the query-bounds suite seeds it: the operation lane had
    // no memory coverage of its own.
    process.env.DEZFIL_QUERY_MEMORY_MB = "64";
    resetQueryInstance();
    try {
      const job = await run("sql_step", {
        sql: "SELECT hash(a.range) AS h FROM (SELECT * FROM range(50000000) ORDER BY hash(range)) a",
        name: "hungry",
      });
      expect(job.state).toBe("failed");
      expect(job.errorCode).toBe("query_memory_exceeded");
      expect(job.errorMessage).toContain("memory budget");
    } finally {
      delete process.env.DEZFIL_QUERY_MEMORY_MB;
      resetQueryInstance();
    }
  }, 60_000);
});

describe("what a verb refuses, it refuses at admission", () => {
  const refusal = async (operation: string, parameters: Record<string, unknown>) => {
    try {
      await startRun(testAccountScope(), { operation, parameters });
      return null;
    } catch (error) {
      return error as { code?: string; message?: string };
    }
  };

  it("refuses an input that is not a table, naming it", async () => {
    const error = await refusal("centroid", { input: "nowhere", name: "x" });
    expect(error?.code).toBe("not_found");
    expect(error?.message).toMatch(/^The table "nowhere" is not available\./);
  });

  it("refuses a missing column in a sentence that survives a noun role", async () => {
    // "nothing to grouping column" shipped; the template
    // now says what the column would have been used as.
    const error = await refusal("group_summarize", {
      input: "points",
      group_by: ["colour"],
      aggregates: [{ aggregate: "count" }],
      name: "x",
    });
    expect(error?.code).toBe("invalid_request");
    expect(error?.message).toContain('to use as the grouping column');
    expect(error?.message).not.toMatch(/nothing to grouping/);
  });

  it("every ground-metre value refuses past the ceiling, and takes it exactly", async () => {
    // D3: half the WGS84 meridional circumference, served, and refused at admission — 1e12 was
    // accepted without comment (browser round). Five parameters, one contract; the ceiling itself
    // passes admission (asserted at the compile gate, so nothing giant actually runs), one metre
    // above it is refused with the curated sentence.
    const past = GROUND_METRES_MAX + 1;
    const cases: [string, Record<string, unknown>, string][] = [
      ["buffer", { input: "squares", name: "x" }, "distance"],
      ["simplify", { input: "squares", name: "x" }, "tolerance"],
      [
        "nearest_join",
        { left: "points", right: "squares", name: "x" },
        "max_distance",
      ],
      [
        "filter_by_location",
        { input: "points", mask: "squares", relation: "within_distance", name: "x" },
        "distance",
      ],
      ["cluster_by_distance", { input: "points", name: "x" }, "distance"],
    ];
    for (const [operation, base, key] of cases) {
      const error = await refusal(operation, { ...base, [key]: past });
      expect(error?.code, operation).toBe("invalid_request");
      expect(error?.message, operation).toContain("20,003,932");
      await expect(
        compileOperation(testAccountScope(),
          operation,
          { ...base, [key]: GROUND_METRES_MAX },
          { requireName: false },
        ),
        operation,
      ).resolves.toBeDefined();
    }
  }, 60_000);

  it("refuses a column the table does not have, and lists the ones it does", async () => {
    const error = await refusal("filter_rows", {
      input: "points",
      field: "colour",
      comparison: "equals",
      value: "red",
      name: "x",
    });
    expect(error?.code).toBe("invalid_request");
    expect(error?.message).toContain("colour");
    expect(error?.message).toContain("kind");
  });

  it("says in words which column of a match is missing, unknown or already there", async () => {
    const join = { left: "points", right: "keys", left_key: "kind", right_key: "kind", name: "x" };
    const said = async (operation: string, params: Record<string, unknown>) => (await refusal(operation, params))?.message;
    expect(await said("join_by_key", { ...join, left_key: "" })).toBe("Choose a column of the first table.");
    expect(await said("join_by_key", { ...join, right_key: "" })).toBe("Choose a column of the second table.");
    expect(await said("join_by_key", { ...join, right_key: "colour" })).toBe('"keys" has no column called "colour" to match. Its columns are: kind, label.');
    expect(await said("join_by_key", { ...join, carry: ["colour"] })).toBe('"keys" has no column called "colour" to bring over. Its columns are: kind, label.');
    expect(await said("join_by_key", { ...join, carry: [7] })).toBe("Each column to bring over must be the name of a column.");
    expect(await said("nearest_join", { left: "points", right: "squares", carry: ["name"], name: "x" }))
      .toBe('"name" is already a column of "points", so bringing it over would produce two columns of that name. Rename it on the way in, or leave it out.');
  });

  it("refuses a distance that is not a positive number", async () => {
    for (const tolerance of [0, -5, "500", null]) {
      const error = await refusal("simplify", {
        input: "squares",
        tolerance,
        name: "x",
      });
      expect(error?.code, String(tolerance)).toBe("invalid_request");
    }
  });

  it("refuses a geometryless input to a verb that needs geometry", async () => {
    const error = await refusal("centroid", { input: "keys", name: "x" });
    expect(error?.code).toBe("invalid_request");
    expect(error?.message).toMatch(/no geometry/i);
  });

  it("refuses a measured verb over data too wide for one projection", async () => {
    // **End to end, through admission** — not at the strategy. Before repair
    // the extent came from the first row, so this refusal could not fire at
    // all; the fixture's first point is deliberately in-band and a later one
    // is not, which is exactly the case that used to pass.
    const wide = path.join(dir, "wide.geojson");
    await writeFile(
      wide,
      JSON.stringify({
        type: "FeatureCollection",
        features: [0.5, 40].map((lon) => ({
          type: "Feature",
          properties: { name: `p${lon}` },
          geometry: { type: "Point", coordinates: [lon, 10] },
        })),
      }),
    );
    await ingestFile(testAccountScope(), wide, "wide.geojson");

    const error = await refusal("nearest_join", {
      left: "wide",
      right: "points",
      name: "x",
    });
    expect(error?.code).toBe("measurement_crs_unavailable");
    // Both inputs count: 0.2° to 40° E, judged at 0.2° N, the latitude
    // nearest the equator, where a degree of longitude is longest.
    expect(error?.message).toMatch(/spans 39\.8° of longitude, too wide/i);
  }, 60_000);

  it("refuses a table whose geometry class the input does not accept", async () => {
    // The picker filters what it offers; an API caller is not the picker.
    const error = await refusal("simplify", {
      input: "points",
      tolerance: 100,
      name: "x",
    });
    expect(error?.code).toBe("invalid_request");
    expect(error?.message).toMatch(/point/i);
  });

  it("refuses an aggregate a column cannot take, before a job exists", async () => {
    const error = await refusal("group_summarize", {
      input: "points",
      aggregates: [{ aggregate: "sum", field: "kind" }],
      name: "x",
    });
    expect(error?.code).toBe("invalid_request");
    expect(error?.message).toMatch(/not a numeric column/i);
  });

  it("refuses grouping by geometry in a verb that answers no geometry", async () => {
    const error = await refusal("group_summarize", {
      input: "points",
      // The CSV path names its geometry column `geometry`.
      group_by: ["geometry"],
      aggregates: [{ aggregate: "count" }],
      name: "x",
    });
    expect(error?.code).toBe("invalid_request");
    expect(error?.message).toMatch(/group by an attribute/i);
  });

  it("refuses a carried column that collides with one the left already has", async () => {
    const error = await refusal("nearest_join", {
      left: "points",
      right: "squares",
      carry: ["name"],
      name: "x",
    });
    expect(error?.code).toBe("invalid_request");
    expect(error?.message).toContain("name");
    expect(error?.message).toMatch(/two columns of that name/i);
  });

  it("refuses an aggregate it does not offer with those it does, and one with no column", async () => {
    expect(
      (
        await refusal("group_summarize", {
          input: "points",
          aggregates: [{ aggregate: "median", field: "weight" }],
          name: "x",
        })
      )?.message,
    ).toBe("What to calculate must be one of these: count, sum, mean, min, max.");
    expect(
      (
        await refusal("group_summarize", {
          input: "points",
          aggregates: [{ aggregate: "sum" }],
          name: "x",
        })
      )?.message,
    ).toBe("Choose a column for each calculation.");
  });
});
