import { mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { resetQueryInstance, withConnection } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { closeMetadataDb } from "@/lib/metadata/db";
import { executeQuery } from "@/lib/query/execute";
import { exportTable } from "@/lib/table-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { exportGeoJsonSeq } from "@/lib/tiles/export";
import { ensureTileDirs, tileScratchDir } from "@/lib/tiles/paths";
import { POINTS_VIZ } from "@/lib/viz";
import { exportLayerResult, exportQueryResult } from "./layer-export";

/**
 * A GeoJSON file has no time differences, and the engine's writer refuses a
 * column of them. Every file written as one holds the text a CSV has.
 */
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb(); resetQueryInstance(); ensureTileDirs();
});
afterEach(async () => {
  closeMetadataDb(); resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const SQL = `SELECT 'Mitte' AS name, INTERVAL '26 hours' + INTERVAL '1 month' AS waited, NULL::INTERVAL AS missing, TIME '02:00:00' AS opens, 7 AS n, ST_Point(13.4, 52.5) AS geom`;
const TEXT = { name: "Mitte", waited: "1 month 26:00:00", missing: null, opens: "02:00:00", n: 7 };
type Collection = { features: { geometry: unknown; properties: Record<string, unknown> }[] };
const read = async (file: { path: string; cleanup: () => Promise<void> }) => {
  try { return (JSON.parse(await readFile(file.path, "utf8")) as Collection).features; } finally { await file.cleanup(); }
};

/** A GeoParquet file's columns by their types, and its row as the engine reads it. */
const TYPED = { types: { name: "VARCHAR", waited: "INTERVAL", missing: "INTERVAL", opens: "TIME", n: "INTEGER" },
  row: { name: "Mitte", waited: { months: 1, days: 0, micros: "93600000000" }, missing: null, opens: "02:00:00", n: 7 } };
const typed = async (file: { path: string; cleanup: () => Promise<void> }) => {
  try {
    return await withConnection(async (conn) => {
      const read = await conn.runAndReadAll(`SELECT name, waited, missing, opens, n FROM read_parquet('${file.path}')`);
      const types = read.columnTypes().map(String);
      return { types: Object.fromEntries(read.columnNames().map((column, at) => [column, types[at]])), row: read.getRowObjectsJson()[0] };
    });
  } finally { await file.cleanup(); }
};

it("a query's GeoJSON holds a time difference as text", async () => {
  const [feature] = await read(await exportQueryResult(testAccountScope(), SQL, "geojson"));
  expect(feature).toMatchObject({ geometry: { type: "Point" }, properties: TEXT });
});

it("the same within a list, a row or a map, whatever the columns are called", async () => {
  const [feature] = await read(await exportQueryResult(testAccountScope(), `SELECT [INTERVAL 3 DAY, INTERVAL 0 DAY] AS "INTERVAL", {'INTERVAL': INTERVAL 1 HOUR, 'kind': 'INTERVAL'::ENUM('INTERVAL', 'other')} AS "a ""quoted"" one",
    MAP {'first': INTERVAL 2 MONTH} AS spans, {'INTERVAL': 5} AS plain, ST_Point(1, 2) AS geom`, "geojson"));
  // The writer itself spreads a row over its fields.
  expect(feature.properties).toEqual({
    INTERVAL: ["3 days", "00:00:00"], 'a "quoted" one.INTERVAL': "01:00:00", 'a "quoted" one.kind': "INTERVAL", spans: { first: "2 months" }, "plain.INTERVAL": 5,
  });
});

it("a layer's GeoJSON holds it as text", async () => {
  const [feature] = await read(await exportLayerResult(testAccountScope(), { name: "Waiting", sql: SQL, filters: [], viz: POINTS_VIZ }, "geojson"));
  expect(feature.properties).toEqual(TEXT);
});

it("a table's GeoJSON holds it as text, and its CSV and GeoParquet are as they were", async () => {
  const source = path.join(dir, "waiting.parquet");
  await withConnection(async (conn) => { await conn.run(`COPY (${SQL}) TO '${source}' (FORMAT parquet)`); });
  const { name } = await ingestFile(testAccountScope(), source, "waiting.parquet");
  const [feature] = await read(await exportTable(testAccountScope(), name, "geojson"));
  expect(feature).toMatchObject({ geometry: { type: "Point", coordinates: [13.4, 52.5] }, properties: TEXT });
  const csv = await exportTable(testAccountScope(), name, "csv");
  try { expect(await readFile(csv.path, "utf8")).toContain("Mitte,1 month 26:00:00,,02:00:00,7,"); } finally { await csv.cleanup(); }
  expect(await typed(await exportTable(testAccountScope(), name, "geoparquet"))).toEqual(TYPED);
});

it("the GeoParquet of a query and of a layer keeps it a time difference", async () => {
  expect(await typed(await exportQueryResult(testAccountScope(), SQL, "geoparquet"))).toEqual(TYPED);
  expect(await typed(await exportLayerResult(testAccountScope(), { name: "Waiting", sql: SQL, filters: [], viz: POINTS_VIZ }, "geoparquet"))).toEqual(TYPED);
});

it("the features a layer's tiles are cut from hold it as text", async () => {
  const out = path.join(tileScratchDir(), "waiting.geojsonl");
  expect(await exportGeoJsonSeq(testAccountScope(), { sql: SQL, filters: [], geometryColumn: "geom", columns: ["name", "waited", "opens"] }, out)).toBe(1);
  expect(JSON.parse(await readFile(out, "utf8"))).toMatchObject({ id: 1, properties: { name: TEXT.name, waited: TEXT.waited, opens: TEXT.opens } });
});

it("the API's answer to a query keeps the value it had", async () => {
  const { preview } = await executeQuery(testAccountScope(), SQL);
  expect(preview[0].waited).toEqual({ months: 1, days: 0, micros: "93600000000" });
});
