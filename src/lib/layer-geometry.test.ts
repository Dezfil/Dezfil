import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resultIsMappable } from "@/components/query-promote";
import { resetQueryInstance } from "@/lib/duckdb";
import { isGeometryColumn } from "@/lib/geometry-column";
import { inspectLayerGeometry } from "@/lib/layer-geometry";
import { createLayer } from "@/lib/layer-service";
import { renderLayer } from "@/lib/layer-render";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { executeQuery } from "@/lib/query/execute";
import { testAccountScope } from "@/lib/test-support/accounts";

/**
 * What a geometry column is. The pages say from a result's column types
 * whether it can become a layer, and the server decides it when it is asked
 * for one: with the engine's own types, both say the same.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(initialDir, "layer-geometry-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
});
afterAll(async () => {
  closeMetadataDb(); resetQueryInstance();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

const POINT = "ST_Point(13.4, 52.5)";
describe("a result and the layer made of it", () => {
  it.each([
    ["a shape", `SELECT ${POINT} AS geom`, "geom"],
    ["a shape with its coordinate system", `SELECT ST_SetCRS(${POINT}, 'EPSG:4326') AS geom`, "geom"],
    ["the kind of a shape", `SELECT ST_GeometryType(${POINT}) AS kind`, null],
    ["a list of shapes", `SELECT [${POINT}] AS shapes`, null],
    ["both before a shape", `SELECT ST_GeometryType(${POINT}) AS kind, [${POINT}] AS shapes, ${POINT} AS geom`, "geom"],
  ] as [string, string, string | null][])("agree on %s", async (_, sql, column) => {
    const scope = testAccountScope();
    expect(resultIsMappable(await executeQuery(scope, sql))).toBe(column !== null);
    const inspected = await inspectLayerGeometry(scope, sql).then((found) => found.geometryColumn, (error: Error) => error.message);
    if (column === null) expect(inspected).toBe("To become a layer, a result needs a geometry column with points, lines or polygons. This one has none. A function such as ST_Point makes one.");
    else expect(inspected).toBe(column);
  });

  it("draws the shape that stands behind its kind", async () => {
    const scope = testAccountScope();
    const map = createMap(scope, "Survey");
    const layer = await createLayer(scope, map.id, { name: "Stops", sql: `SELECT ST_GeometryType(${POINT}) AS kind, ${POINT} AS geom` }, { expectedRevision: map.editRevision });
    expect(await renderLayer(scope, layer)).toMatchObject({ ok: true, featureCount: 1 });
  });
});

it("reads a coordinate system written over several lines", () => {
  expect(isGeometryColumn(`GEOMETRY('LOCAL_CS["Carte d''ici",\n UNIT["m",1]]')`)).toBe(true);
  expect(isGeometryColumn(`GEOMETRY('EPSG:4326')[]`)).toBe(false);
});
