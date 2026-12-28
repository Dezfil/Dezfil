import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { renderLayer } from "@/lib/layer-render";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import type { Layer } from "@/lib/metadata/maps";
import { testAccountScope } from "@/lib/test-support/accounts";
import type { LayerFilter } from "@/lib/viz";
import { renderLayerWithSelections } from "@/lib/widget-service";

/** Each layer type a reader's selection draws anew on the server, against the
 * same layer whose own SQL says what the selection does. */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let mapId: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(initialDir, "layer-selections-")); process.env.DEZFIL_DATA_DIR = directory;
  closeMetadataDb(); resetQueryInstance();
  const rows = Array.from({ length: 240 }, (_, i) => `${"ABC"[i % 3]},${i % 7 === 0 ? "" : i},2026-01-${String(1 + (i % 28)).padStart(2, "0")} 12:00:00,${13 + (i % 16) / 40},${52 + (i % 11) / 40}`);
  const source = path.join(directory, "trips.csv"); await writeFile(source, `cat,riders,at,lon,lat\n${rows.join("\n")}\n`);
  await ingestFile(testAccountScope(), source, "trips.csv");
  mapId = createMap(testAccountScope(), "dash").id;
});
afterAll(async () => { closeMetadataDb(); resetQueryInstance(); process.env.DEZFIL_DATA_DIR = initialDir; await rm(directory, { recursive: true, force: true }); });

const TYPES = {
  hexbin: { type: "hexbin", cellKm: 4, aggregate: { fn: "avg", attribute: "riders" } },
  grid: { type: "grid", cellKm: 4, aggregate: { fn: "sum", attribute: "riders" } },
  cluster: { type: "cluster", radiusPx: 64, color: { fn: "avg", attribute: "riders" }, showCounts: true },
  heatmap: { type: "heatmap", radiusPx: 30, intensity: 1, weight: "riders" },
};
const SELECTIONS: [string, LayerFilter[], string][] = [
  ["values", [{ field: "cat", kind: "values", values: ["A", "C"] }], "cat IN ('A', 'C')"],
  ["a range", [{ field: "riders", kind: "range", min: 40, max: 90 }], "riders BETWEEN 40 AND 90"],
  ["values and a range", [{ field: "cat", kind: "values", values: ["B"] }, { field: "riders", kind: "range", min: 100, max: null }], "cat = 'B' AND riders >= 100"],
  ["nothing that is there", [{ field: "cat", kind: "values", values: ["-- '; /* $$"] }], "false"],
];
const SQL = {
  "a table": "SELECT * FROM trips",
  "a WITH clause and an end to trim": "WITH t AS (SELECT * FROM trips WHERE lat < 52.2) SELECT t.* FROM t /* the south */; -- done",
  "a semicolon in a value": "SELECT *, 'a; -- b' AS note FROM trips ORDER BY riders LIMIT 200",
};

describe.each(Object.entries(TYPES))("a %s layer under a selection", (_type, viz) => {
  it.each(Object.entries(SQL))("draws what its own SQL would, from %s", async (_name, sql) => {
    const layer = (text: string, filters: LayerFilter[] = []) => ({ id: "trips", mapId, name: "Trips", sql: text, filters, viz, tooltip: [], popup: [] }) as unknown as Layer;
    const drawn = (answer: unknown) => {
      const { ok, featureCount, geojson } = answer as { ok: boolean; featureCount: number; geojson: { features: unknown[] } };
      return { ok, featureCount, features: geojson.features.map((f) => JSON.stringify(f)).sort() };
    };
    const inner = sql.replace(/ \/\* the south \*\/; -- done$/, "");
    const all = drawn(await renderLayer(testAccountScope(), layer(sql)));
    for (const [what, selection, condition] of SELECTIONS) {
      const expected = drawn(await renderLayer(testAccountScope(), layer(`SELECT * FROM (${inner}) AS own WHERE ${condition}`)));
      expect(drawn(await renderLayerWithSelections(testAccountScope(), layer(sql), selection)), what).toEqual(expected);
      expect(expected.ok).toBe(true);
      expect(expected.features, what).not.toEqual(all.features);
      expect(expected.features.length > 0, what).toBe(condition !== "false");
    }
    // A filter the layer keeps holds beside the reader's. (A range it keeps on
    // a cluster or a heatmap would go to the browser instead.)
    const kept: LayerFilter[] = [{ field: "cat", kind: "values", values: ["A", "B"] }];
    expect(drawn(await renderLayerWithSelections(testAccountScope(), layer(sql, kept), SELECTIONS[1][1])))
      .toEqual(drawn(await renderLayer(testAccountScope(), layer(`SELECT * FROM (${inner}) AS own WHERE cat IN ('A', 'B') AND riders BETWEEN 40 AND 90`))));
  });
});
