import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { admit } from "@/lib/operations/run-admission";
import { testAccountScope } from "@/lib/test-support/accounts";
import { answerLimitMs, READINGS } from "./answer-limit";

/** The readings the server makes before it answers a start: the limit in the
 * browser is worked out from their number. */
const readings = vi.hoisted(() => ({ made: 0 }));
vi.mock("@/lib/query/bounded", async (original) => {
  const real = await original<typeof import("@/lib/query/bounded")>();
  return { ...real, boundedEvaluation: (...asked: Parameters<typeof real.boundedEvaluation>) => { readings.made += 1; return real.boundedEvaluation(...asked); } };
});

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
  resetQueryInstance();
  const file = path.join(dir, "stations.csv");
  await writeFile(file, "name,size,lon,lat\na,1,13.4,52.5\nb,9,13.6,52.7\nc,9,13.6,52.7\n");
  await ingestFile(testAccountScope(), file, "stations.csv");
  await writeFile(file, "station,line\na,U1\nb,U2\n");
  await ingestFile(testAccountScope(), file, "lines.csv");
}, 60_000);
afterAll(async () => {
  closeMetadataDb();
  resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

it.each<[string, Record<string, unknown>]>([
  ["join_by_key", { left: "stations", right: "lines", left_key: "name", right_key: "station", carry: ["line"] }],
  ["hotspot", { input: "stations", resolution: 7, value: "sum", field: "size" }],
  ["nearest_join", { left: "stations", right: "stations", carry: [] }],
  ["cluster_by_distance", { input: "stations", distance: 500 }],
  ["measure_columns", { input: "stations", measures: ["length"] }],
  ["group_summarize", { input: "stations", group_by: ["name"], aggregates: [{ aggregate: "count" }] }],
])("starting %s reads no more often than the browser allows for", async (operation, parameters) => {
  readings.made = 0;
  await admit(testAccountScope(), { operation, parameters: { ...parameters, name: "out" } });
  expect(readings.made).toBeGreaterThan(0);
  expect(readings.made).toBeLessThanOrEqual(READINGS);
}, 60_000);

it("waits longer than all of them can take, each run again to its last limit", () => {
  expect(answerLimitMs(60_000)).toBeGreaterThan(READINGS * 3 * 60_000);
});
