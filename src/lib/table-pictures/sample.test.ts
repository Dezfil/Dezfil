import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EvaluationCancelled } from "@/lib/api/errors";
import * as engine from "@/lib/duckdb";
import { boundsOf } from "@/lib/geo-bounds";
import { limits } from "@/lib/limits";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import { SHAPES_DRAWN, tableShapes } from "./sample";

let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { vi.restoreAllMocks(); await cleanupGeometryTest(dir); });

const shapes = async (select: string, geometryType = "POINT") => tableShapes(await stored(select, { geometryColumn: "geom", geometryType }));

it("draws every shape of a small table, whatever its kind", async () => {
  for (const [select, kinds] of [
    ["SELECT ST_Point(13 + i / 100, 52) AS geom FROM range(3) t(i)", ["Point", "Point", "Point"]],
    ["SELECT ST_GeomFromText('LINESTRING (13 52, 13.1 52.1, 13.4 52)') AS geom", ["LineString"]],
    ["SELECT ST_MakeEnvelope(13 + i, 52, 13.5 + i, 52.5) AS geom FROM range(2) t(i)", ["Polygon", "Polygon"]],
    ["SELECT ST_GeomFromText(g) AS geom FROM (VALUES ('POINT (1 2)'), ('POINT EMPTY'), (NULL)) t(g)", ["Point"]],
  ] as const) {
    const drawn = await shapes(select);
    expect(drawn?.features.map((feature) => (feature.geometry as { type: string }).type), select).toEqual(kinds);
  }
});

it.each([
  ["no rows", "SELECT ST_Point(1, 2) AS geom WHERE false"],
  ["no shape in any row", "SELECT NULL::GEOMETRY AS geom FROM range(3)"],
  ["only empty shapes", "SELECT ST_GeomFromText('POINT EMPTY') AS geom"],
])("draws nothing of a table with %s", async (_, select) => {
  expect(await shapes(select)).toBeNull();
});

it("draws nothing of a table without a geometry column", async () => {
  expect(await tableShapes(await stored("SELECT 1 AS id"))).toBeNull();
});

it("thins a large table over the whole of it, not to its first rows", async () => {
  // In order from west to east, as many files are.
  const drawn = await shapes("SELECT ST_Point(i / 10000, 50 + (i % 100) / 100) AS geom FROM range(300000) t(i)");
  expect(drawn!.features).toHaveLength(SHAPES_DRAWN[0]);
  const tenths = new Array<number>(10).fill(0);
  for (const { geometry } of drawn!.features) tenths[Math.floor((geometry as { coordinates: number[] }).coordinates[0] / 3)] += 1;
  for (const share of tenths) { expect(share).toBeGreaterThan(400); expect(share).toBeLessThan(600); }
});

it("draws a shape no finer than the picture can show, at its own place", async () => {
  const circle = "SELECT ST_Buffer(ST_Point(13, 52), 1, 2000) AS geom";
  const drawn = await shapes(circle, "POLYGON");
  const ring = (drawn!.features[0].geometry as { coordinates: number[][][] }).coordinates[0];
  expect(ring.length).toBeGreaterThan(20);
  expect(ring.length).toBeLessThan(200);
  const [[west, south], [east, north]] = boundsOf([drawn])!;
  for (const [found, is] of [[west, 12], [south, 51], [east, 14], [north, 53]]) expect(found).toBeCloseTo(is, 1);
});

it("draws fewer when the shapes weigh too much together", async () => {
  // Zigzags as wide as the world: nothing of them can be left out.
  const zigzag = "SELECT ST_MakeLine(list_transform(range(200), lambda j: ST_Point(-170 + j * 1.7, CASE WHEN j % 2 = 0 THEN -60 ELSE 60 END + i / 1000))) AS geom FROM range(3000) t(i)";
  expect((await shapes(zigzag, "LINESTRING"))!.features).toHaveLength(SHAPES_DRAWN[1]);
});

it.each(["its time is over", "it is cut off"])("answers only when the engine has stopped, when %s", async (why) => {
  const table = await stored("SELECT ST_Point(13, 52) AS geom", { geometryColumn: "geom", geometryType: "POINT" });
  const caller = new AbortController(), stopped = Promise.withResolvers<void>();
  let reading: ReturnType<typeof currentTrustedOperation>, answered = false;
  if (why === "its time is over") vi.spyOn(limits, "queryTimeoutMs", "get").mockReturnValue(20);
  vi.spyOn(engine, "withConnection").mockImplementationOnce(async () => { reading = currentTrustedOperation(); await stopped.promise; return undefined; });
  const work = tableShapes(table, caller.signal).catch((error: unknown) => error).finally(() => { answered = true; });
  try {
    await vi.waitFor(() => expect(reading).toBeDefined());
    if (why === "it is cut off") caller.abort();
    await vi.waitFor(() => expect(reading!.signal.aborted).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).toBe(false);
  } finally { stopped.resolve(); }
  if (why === "it is cut off") expect(await work).toBeInstanceOf(EvaluationCancelled);
  else expect(await work).toMatchObject({ code: "query_timeout" });
});
