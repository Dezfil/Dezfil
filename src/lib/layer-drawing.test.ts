import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyFileSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DuckDBConnection } from "@duckdb/node-api";
import { RemoteConnection } from "@/lib/engine/remote";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { imageIdentity, layerDrawing } from "@/lib/layer-drawing";
import { createLayer, updateLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { Layer, MapRecord } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { DataTable } from "@/lib/metadata/tables";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { fileDataset, shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import type { AccountScope } from "@/lib/auth/scope";

/**
 * A layer's inline answer goes out under a tag that names all it was drawn
 * from. Ada owns `roads` and `parks`, both filed in her project P, whose map
 * draws `roads`; Bob is a viewer of P. Each case reads the layer, sees the
 * held answer confirmed without a drawing, changes one input, and must get
 * the layer drawn again.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
const zone = process.env.TZ;
let directory: string, ada: AccountScope, map: MapRecord, layer: Layer;
let tables: Record<string, DataTable>;

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "layer-drawing-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  ada = testAccountScope(undefined, "ada"); testAccountScope(undefined, "bob");
  tables = {};
  for (const name of ["roads", "parks"]) {
    const file = path.join(directory, `${name}.csv`);
    await writeFile(file, `kind,size,at,lon,lat\n${name} a,1,2020-01-01,1,2\n${name} b,2,2021-01-01,3,4\n${name} c,3,2022-01-01,5,6\n`);
    tables[name] = await ingestFile(ada, file, `${name}.csv`);
  }
  shareProject("ada", "P", [["bob", "viewer"]], [tables.roads.id, tables.parks.id]);
  map = createMap(ada, "Survey", "P");
  layer = await createLayer(ada, map.id, { name: "Roads", sql: "SELECT * FROM roads" }, revision());
});
afterEach(async () => {
  vi.restoreAllMocks();
  await tileBuildsSettled();
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds(); vi.unstubAllEnvs();
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  await rm(directory, { recursive: true, force: true });
});

const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
const edit = async (fields: Parameters<typeof updateLayer>[2]) => { layer = await updateLayer(ada, layer.id, fields, revision()); };
const run = (sql: string, ...values: unknown[]) => { expect(metadataDb().prepare(sql).run(...values).changes).toBe(1); };

async function read(tag?: string | null, account = "ada") {
  const { GET } = await import("@/app/api/layers/[id]/render/route");
  const request = testAccountRequest(new Request(`http://instance.test/api/layers/${layer.id}/render`, tag ? { headers: { "if-none-match": tag } } : {}), undefined, account);
  const response = await GET(request, { params: Promise.resolve({ id: layer.id }) });
  const text = await response.text();
  return { status: response.status, tag: response.headers.get("etag"), caching: response.headers.get("cache-control"), text,
    body: text ? JSON.parse(text) as { ok: boolean; mode?: string; featureCount?: number } : null };
}
/** The layer read once, and the held answer confirmed. */
async function held(account = "ada"): Promise<string> {
  const whole = await read(null, account);
  expect(whole).toMatchObject({ status: 200, caching: "private, no-cache", body: { ok: true, mode: "inline" } });
  expect(whole.tag).toMatch(/^"[\w-]{43}"$/);
  expect(await read(whole.tag, account)).toMatchObject({ status: 304, tag: whole.tag, caching: "private, no-cache", text: "" });
  return whole.tag!;
}

describe("an unchanged layer", () => {
  it("is confirmed without an evaluation, however the tag is written", async () => {
    const tag = await held();
    const stream = vi.spyOn(RemoteConnection.prototype, "stream"), asked = vi.spyOn(DuckDBConnection.prototype, "runAndReadAll");
    for (const written of [tag, `W/${tag}`, `"other", ${tag}`]) expect((await read(written)).status, written).toBe(304);
    expect(stream).not.toHaveBeenCalled(); expect(asked).not.toHaveBeenCalled();
    expect((await read('"other"')).status).toBe(200);
    expect(stream).toHaveBeenCalled();
  });

  it("answers what it answered before the tag", async () => {
    const whole = await read();
    expect(whole.body).toMatchObject({ featureCount: 3, geojson: { features: [{ properties: { kind: "roads a", size: 1 } }, {}, {}] } });
  });
});

describe("every input of a drawing moves its tag", () => {
  const widget = (field: string) => ({ id: "w", type: "category", layerId: layer.id, title: "W", field, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true });
  const replaceArtifact = (name: string, by: string) => {
    const file = `tables/${name}-again.parquet`;
    copyFileSync(path.join(directory, tables[by].file), path.join(directory, file));
    run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables[name].id);
  };
  it.each<[string, () => void | Promise<void>]>([
    ["the layer's SQL", () => edit({ sql: "SELECT * FROM roads WHERE size > 1" })],
    ["its style", () => edit({ style: { ...layer.style, pointRadiusBy: { attribute: "size", domain: [1, 3], range: [2, 8] } } as never })],
    ["its filters", () => edit({ filters: [{ kind: "values", field: "kind", values: ["roads a"] }] as never })],
    ["its type", () => edit({ viz: { type: "grid", cellKm: 50, aggregate: { fn: "count" } } as never })],
    ["its tooltip fields", () => edit({ tooltip: ["size"] })],
    ["its pop-up fields", () => edit({ popup: ["size"] })],
    ["the map's timeline", () => run("UPDATE maps SET timeline = ? WHERE id = ?", JSON.stringify({ layerId: layer.id, field: "at", speed: 1 }), map.id)],
    ["the map's widgets", () => run("UPDATE maps SET widgets = ? WHERE id = ?", JSON.stringify([widget("size")]), map.id)],
    ["new data in the dataset", () => replaceArtifact("roads", "parks")],
    ["the dataset's geometry column", () => run("UPDATE data_tables SET geometry_column = NULL WHERE id = ?", tables.roads.id)],
    ["another dataset taking the name", () => { run("UPDATE data_tables SET name = 'streets' WHERE id = ?", tables.roads.id); run("UPDATE data_tables SET name = 'roads' WHERE id = ?", tables.parks.id); }],
    ["an artifact replaced on disk under its name", () => { const file = path.join(directory, tables.roads.file); copyFileSync(path.join(directory, tables.parks.file), file); utimesSync(file, 1, 1); }],
    ["features drawn per layer", () => { vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "40000"); }],
    ["bytes drawn per layer", () => { vi.stubEnv("DEZFIL_RENDER_CAP_BYTES", "30000000"); }],
    ["the time zone", () => { process.env.TZ = Intl.DateTimeFormat().resolvedOptions().timeZone === "Asia/Tehran" ? "UTC" : "Asia/Tehran"; }],
  ])("%s", async (_, change) => {
    const tag = await held();
    await change();
    const again = await read(tag);
    expect(again.status).toBe(200);
    expect(again.tag).not.toBe(tag);
  });

  it("the reader, and what the reader reaches", async () => {
    const [own, his] = [await held(), await held("bob")];
    expect(his).not.toBe(own);
    expect((await read(own, "bob")).status).toBe(200);
    // A dataset the SQL does not name, then the one it does.
    unfileDataset("P", tables.parks.id);
    const narrower = await read(his, "bob");
    expect(narrower.status).toBe(200); expect(narrower.tag).not.toBe(his);
    expect((await read(own)).status).toBe(304);
    unfileDataset("P", tables.roads.id);
    expect(await read(narrower.tag, "bob")).toMatchObject({ status: 200, tag: null, caching: "private, no-store", body: { ok: false } });
    fileDataset("P", tables.roads.id); fileDataset("P", tables.parks.id);
    expect((await read(his, "bob")).status).toBe(304);
  });

  it("the build and the engine's extensions, in the image, where a restart alone moves nothing", () => {
    const image = path.join(directory, "image"), extensions = path.join(image, "extensions");
    mkdirSync(path.join(image, ".next"), { recursive: true }); mkdirSync(path.join(extensions, "v1"), { recursive: true });
    writeFileSync(path.join(image, ".next/BUILD_ID"), "one"); writeFileSync(path.join(extensions, "v1/spatial.duckdb_extension"), "spatial");
    vi.spyOn(process, "cwd").mockReturnValue(image);
    expect(imageIdentity()).toBeNull();
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("DUCKDB_EXTENSION_DIR", extensions);
    const first = imageIdentity();
    expect(first).toContain("one"); expect(imageIdentity()).toBe(first);
    writeFileSync(path.join(extensions, "v1/spatial.duckdb_extension"), "spatial again");
    const second = imageIdentity();
    expect(second).not.toBe(first);
    writeFileSync(path.join(image, ".next/BUILD_ID"), "two");
    expect(imageIdentity()).not.toBe(second);
    vi.stubEnv("DUCKDB_EXTENSION_DIR", path.join(image, "none"));
    expect(imageIdentity()).toBeNull();
  });
});

describe("what goes out without a tag, never kept", () => {
  const unkept = { status: 200, tag: null, caching: "private, no-store" };
  it("a query that answers otherwise by itself", async () => {
    for (const sql of ["SELECT * FROM roads WHERE \"at\" < now()", "SELECT *, random() AS r FROM roads", "SELECT * FROM roads USING SAMPLE 2 ROWS",
      "SELECT r.* FROM roads r, (SELECT count(*) FROM information_schema.tables)"]) {
      await edit({ sql });
      expect(await read(), sql).toMatchObject({ ...unkept, body: { ok: true } });
    }
  });

  it("a filter on a column named like a clock, which reads the clock once the column is gone", async () => {
    const filters = JSON.stringify([{ kind: "timerange", field: "current_date", min: "2000-01-01", max: null }]);
    // Cells are made on the server, and the filter runs in the engine there.
    run("UPDATE layers SET filters = ?, viz = ? WHERE id = ?", filters, JSON.stringify({ type: "hexbin", cellKm: 1, aggregate: { fn: "count" } }), layer.id);
    expect(await read()).toMatchObject({ ...unkept, body: { ok: true } });
    // Features go to the browser with the filter, which has no such column.
    run("UPDATE layers SET filters = ?, viz = ? WHERE id = ?", filters, JSON.stringify({ type: "points" }), layer.id);
    expect(await read()).toMatchObject({ ...unkept, body: { ok: false } });
  });

  it("tiles and a layer that cannot be drawn", async () => {
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "1");
    expect(await read()).toMatchObject(unkept);
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "");
    run("UPDATE data_tables SET name = 'gone' WHERE id = ?", tables.roads.id);
    expect(await read()).toMatchObject({ ...unkept, body: { ok: false } });
  });

  it("a drawing whose layer, map or data changed under it", async () => {
    for (const change of [
      () => run("UPDATE layers SET updated_at = 'later' WHERE id = ?", layer.id),
      () => run("UPDATE maps SET timeline = ? WHERE id = ?", JSON.stringify({ layerId: layer.id, field: "at", speed: 1 }), map.id),
      () => run("UPDATE data_tables SET name = 'lanes' WHERE id = ?", tables.parks.id),
    ]) {
      const stream = RemoteConnection.prototype.stream;
      const spy = vi.spyOn(RemoteConnection.prototype, "stream").mockImplementationOnce(async function (this: DuckDBConnection, ...args) { change(); return stream.apply(this, args); });
      expect(await read()).toMatchObject({ ...unkept, body: { ok: true } });
      spy.mockRestore();
      await held();
    }
  });

  it("an answer refused after it was written", async () => {
    await edit({ sql: "SELECT *, size + 1 AS next FROM roads" });
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "1");
    const ask = DuckDBConnection.prototype.runAndReadAll;
    vi.spyOn(DuckDBConnection.prototype, "runAndReadAll").mockImplementation(async function (this: DuckDBConnection, ...args) {
      const answer = await ask.apply(this, args);
      if (String(args[0]).includes("duckdb_functions()")) await new Promise((resolve) => setTimeout(resolve, 1200));
      return answer;
    });
    expect(await read()).toMatchObject({ ...unkept, body: { ok: false, error: { code: "query_timeout" } } });
  });

  it("refuses who lost the map, whatever tag they hold", async () => {
    const tag = await held("bob");
    metadataDb().prepare("DELETE FROM project_people WHERE account_id = 'bob'").run();
    expect(await read(tag, "bob")).toMatchObject({ status: 404, tag: null, caching: "private, no-store" });
  });

  it("a map picture's own read, which must be drawn to be recorded", () => {
    expect(layerDrawing(ada, layer)).not.toBeNull();
    expect(layerDrawing({ ...ada, workKey: "work" }, layer)).toBeNull();
  });
});

// Last in this file: it takes the modules afresh, as a new server does.
it("another run of the server moves the tag, outside the container image", async () => {
  const tag = await held();
  closeMetadataDb(); resetQueryInstance(); vi.resetModules();
  const [{ layerDrawing: afresh }, accounts, maps, db] = await Promise.all([import("@/lib/layer-drawing"),
    import("@/lib/test-support/accounts"), import("@/lib/metadata/maps"), import("@/lib/metadata/db")]);
  const again = () => afresh(accounts.testAccountScope(undefined, "ada"), maps.getLayer(layer.id)!)!.tag;
  expect(again()).not.toBe(tag);
  expect(again()).toBe(again());
  db.closeMetadataDb();
});
