import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { renderLayer } from "@/lib/layer-render";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import type { Layer } from "@/lib/metadata/maps";
import { testAccountScope } from "@/lib/test-support/accounts";
import type { LayerFilter } from "@/lib/viz";

/** A filter that the browser applies to a column that is no longer what it
 * was: the layer says so, where it would be empty without a word. */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, mapId: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(initialDir, "filter-columns-")); process.env.DEZFIL_DATA_DIR = directory;
  closeMetadataDb(); resetQueryInstance();
  const source = path.join(directory, "counts.csv");
  await writeFile(source, "day,written,iso,single,count,words,empty,open,lon,lat\n2025-10-04,04.10.2025,2025-10-04,2025-1-4,12,12,,true,13.4,52.5\n2025-10-05,05.10.2025,2025-10-05,2025-1-5,99,99,,false,13.5,52.5\n2025-10-06,unbekannt,unbekannt,unbekannt,7,defekt,,true,13.6,52.5\n");
  await ingestFile(testAccountScope(), source, "counts.csv");
  mapId = createMap(testAccountScope(), "counts").id;
});
afterAll(async () => { closeMetadataDb(); resetQueryInstance(); process.env.DEZFIL_DATA_DIR = initialDir; await rm(directory, { recursive: true, force: true }); });

const drawn = async (...filters: LayerFilter[]) => {
  const layer = { id: "counts", mapId, name: "Counts", sql: "SELECT * FROM counts", filters, viz: { type: "points" }, style: {}, tooltip: [], popup: [] } as unknown as Layer;
  const { ok, featureCount, error } = await renderLayer(testAccountScope(), layer);
  return ok ? featureCount : error;
};
const since = (field: string): LayerFilter => ({ field, kind: "timerange", min: "2025-10-05", max: null });
const from = (field: string): LayerFilter => ({ field, kind: "range", min: 10, max: null });
const refused = (message: string) => ({ code: "invalid_request", message });

it("names a column of dates that became text, with one of its values", async () => {
  expect(await drawn(since("written"))).toEqual(refused("A filter reads dates in “written”, and the column holds texts, such as “04.10.2025”. Write them like 2026-12-31 in the data, or remove the filter."));
});

it("names a column whose days the browser cannot read, though the engine can", async () => {
  expect(await drawn(since("single"))).toMatchObject({ code: "invalid_request", message: expect.stringContaining("the column holds texts, such as “2025-1-4”") });
});

it("names a column that is gone, and one of another kind", async () => {
  expect(await drawn(since("gone"))).toEqual(refused("A filter reads the column “gone”, and the layer’s data has none by that name. Remove the filter, or bring the column back."));
  expect(await drawn(from("gone"))).toMatchObject({ code: "invalid_request" });
  expect(await drawn(since("count"))).toEqual(refused("A filter reads dates in “count”, and the column holds none. Remove the filter, or choose another column."));
  for (const field of ["day", "open"]) expect(await drawn(from(field))).toEqual(refused(`A filter reads numbers in “${field}”, and the column holds none. Remove the filter, or choose another column.`));
  // The browser finds a value by the column's very name.
  expect(await drawn(since("DAY"))).toEqual(refused("A filter reads the column “DAY”, which is called “day” in the layer’s data. Remove the filter and add it again."));
});

it("draws the layer where any value can be read, where there is none, and where the filter holds nothing back", async () => {
  for (const filter of [since("day"), since("iso"), from("count"), from("words"), since("empty"), from("empty"),
    { ...since("written"), min: null } as LayerFilter, { ...since("gone"), min: null } as LayerFilter])
    expect([filter.field, await drawn(filter)]).toEqual([filter.field, 3]);
});
