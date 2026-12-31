import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { resetQueryInstance } from "@/lib/duckdb";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { layerFields, layerFieldStats } from "./layer-fields";

/** Which columns can color, size and raise a layer as numbers. What is
 * offered as one and is none gets every choice refused. */

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-layer-fields-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  closeMetadataDb();
  resetQueryInstance();
});
afterEach(async () => {
  closeMetadataDb();
  resetQueryInstance();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it("tells a time difference and a list of numbers from a number", async () => {
  const scope = testAccountScope(), map = createMap(scope, "Waits");
  const layer = await createLayer(scope, map.id, { name: "Waits", sql: `SELECT i * INTERVAL 18 HOUR AS waits, [i, i] AS pair, i::TINYINT AS small, i::DECIMAL(9, 2) AS price,
    DATE '2026-01-01' AS day, ST_Point(13, 52) AS geometry FROM range(1, 4) AS t(i)` }, { expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
  const { styling } = await layerFields(scope, layer);
  expect(styling.map(({ name, numeric, kind }) => [name, numeric, kind])).toEqual([
    ["waits", false, "text"], ["pair", false, "text"], ["small", true, "numeric"], ["price", true, "numeric"], ["day", false, "time"],
  ]);
  expect(await layerFieldStats(scope, layer, "waits")).toMatchObject({ kind: "text", numeric: false, values: ["18:00:00", "36:00:00", "54:00:00"] });
});

it("says of a column of days that it holds whole days, and of one with times that it does not", async () => {
  const scope = testAccountScope(), map = createMap(scope, "Days");
  const layer = await createLayer(scope, map.id, { name: "Days", sql: `SELECT DATE '2025-05-01' + i::INT AS day, (DATE '2025-05-01' + i::INT)::TIMESTAMP AS midnight,
    ST_Point(13, 52) AS geometry FROM range(6) AS t(i)` }, { expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
  const ends = { min: "2025-05-01T00:00:00", max: "2025-05-06T00:00:00" };
  expect(await layerFieldStats(scope, layer, "day")).toMatchObject({ kind: "time", ...ends, wholeDays: true });
  expect(await layerFieldStats(scope, layer, "midnight")).toMatchObject({ kind: "time", ...ends, wholeDays: false });
});
