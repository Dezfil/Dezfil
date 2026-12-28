import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { computeWidgetValues, renderLayerWithSelections } from "@/lib/widget-service";
import type { Layer } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";

/** A trimming that takes a part of the SQL for a comment. A reader's selection
 * must not be put around such a layer: the engine is asked first. */
vi.mock("@/lib/query/compile", async (original) => {
  const compile = await original<typeof import("@/lib/query/compile")>();
  const wrappable = (sql: string) => sql.includes("/*cut*/") ? sql.slice(0, sql.indexOf("/*cut*/")).trimEnd() : compile.wrappable(sql);
  return { ...compile, wrappable, filteredSql: (sql: string, filters: Parameters<typeof compile.filteredSql>[1]) => compile.filteredSql(wrappable(sql), filters) };
});

const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(initialDir, "widget-closed-")); process.env.DEZFIL_DATA_DIR = directory;
  closeMetadataDb(); resetQueryInstance();
  const source = path.join(directory, "trips.csv"); await writeFile(source, "cat,lon,lat\nA,13.4,52.5\nB,13.5,52.6\n");
  await ingestFile(testAccountScope(), source, "trips.csv");
});
afterAll(async () => { closeMetadataDb(); resetQueryInstance(); process.env.DEZFIL_DATA_DIR = initialDir; await rm(directory, { recursive: true, force: true }); });

it("adds a reader's selection only to SQL that the engine finds closed", async () => {
  const map = createMap(testAccountScope(), "dash");
  const layer = (sql: string) => ({ id: "trips", mapId: map.id, name: "Trips", sql, filters: [], viz: { type: "hexbin", cellKm: 1, aggregate: { fn: "count" } } }) as unknown as Layer;
  const widget = { id: "count", type: "formula", layerId: "trips", title: "Trips", field: "cat", agg: "count", aggField: null, unit: null, note: null, format: null, visible: true } as MapWidget;
  const values = (sql: string) => computeWidgetValues(testAccountScope(), { ...map, widgets: [widget] }, [layer(sql)], []);
  const whole = "SELECT cat, geometry FROM trips WHERE cat = 'A'";
  expect(await values(whole)).toMatchObject({ widgets: [{ value: 1 }], layers: [{ count: 1, total: 1 }] });
  const cut = whole.replace("WHERE", "/*cut*/ WHERE");
  expect(await values(cut)).toMatchObject({ widgets: [{ id: "count", errorCode: "sql_rejected" }], layers: [] });
  const selection = [{ kind: "values" as const, field: "cat", values: ["A", "B"] }];
  expect(await renderLayerWithSelections(testAccountScope(), layer(whole), selection)).toMatchObject({ ok: true, featureCount: 1 });
  expect(await renderLayerWithSelections(testAccountScope(), layer(cut), selection)).toMatchObject({ ok: false, error: { code: "sql_rejected" } });
});
