import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyFileSync, utimesSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DuckDBConnection } from "@duckdb/node-api";
import { GET } from "@/app/api/published/[token]/route";
import type { AccountScope } from "@/lib/auth/scope";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { resetQueryInstance } from "@/lib/duckdb";
import { RemoteConnection } from "@/lib/engine/remote";
import { ingestFile } from "@/lib/ingest/ingest";
import * as layers from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { getLayer, getMap, type Layer, type MapRecord } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { DataTable } from "@/lib/metadata/tables";
import * as tileRender from "@/lib/tiles/render";
import { tileFingerprint } from "@/lib/tiles/build";
import { ensureTileDirs, tileArchivePath } from "@/lib/tiles/paths";
import { testAccountScope } from "@/lib/test-support/accounts";
import { writeStoredSettings } from "@/lib/settings/store";
import { shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { datasetInputs, seedReadyTiles } from "@/lib/test-support/tile-evidence";
import { forgetPublications } from "@/lib/query/publication-namespace";
import { invalidatePublishedToken } from "./publication-resolution";
import { publishMap, resetPublishCache, unpublishMap } from "./publish-service";
import { publishedFieldsSignature } from "./published-fields";
import { resetRateLimits } from "./rate-limit";

/**
 * A published map's answer goes out under a tag that names all it was made
 * from. Ada's map draws her `roads`, and Bob's `rails` where a case asks for
 * it. Each case opens the link, sees the held answer confirmed without a
 * query, changes one thing, and must get the map anew.
 *
 * The view held for its freshness bound is let go before each reading, as if
 * the bound had passed, unless a case is about that view.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, ada: AccountScope, bob: AccountScope, map: MapRecord, layer: Layer, token: string;
let tables: Record<string, DataTable>;

const revision = (id = map.id) => ({ expectedRevision: readDocumentRevision({ kind: "map", id })?.editRevision });
const publish = (id = map.id) => publishMap(ada, id, {}, revision(id)).token;
const run = (sql: string, ...values: unknown[]) => { expect(metadataDb().prepare(sql).run(...values).changes).toBe(1); };
const edit = async (fields: Parameters<typeof layers.updateLayer>[2]) => { layer = await layers.updateLayer(ada, layer.id, fields, revision()); };
async function upload(owner: AccountScope, name: string): Promise<DataTable> {
  const file = path.join(directory, `${name}.csv`);
  await writeFile(file, `kind,size,at,lon,lat\n${name} a,1,2020-01-01,1,2\n${name} b,2,2021-01-01,3,4\n${name} c,3,2022-01-01,5,6\n`);
  return ingestFile(owner, file, `${name}.csv`);
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "publication-tag-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits();
  ada = testAccountScope(undefined, "ada"); bob = testAccountScope(undefined, "bob");
  tables = { roads: await upload(ada, "roads"), parks: await upload(ada, "parks") };
  map = createMap(ada, "Survey");
  layer = await layers.createLayer(ada, map.id, { name: "Roads", sql: "SELECT * FROM roads" }, revision());
  token = publish();
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

interface Read {
  status: number; tag: string | null; caching: string | null; text: string;
  body: { layers: { render: { ok: boolean; mode?: string; tiles?: { state: string }; featureCount?: number } }[]; timeline: unknown } | null;
}
/** The link opened, with the tag a browser holds. */
async function open(tag?: string | null, link = token, within = false): Promise<Read> {
  if (!within) invalidatePublishedToken(link);
  const request = socketRequest(new Request(`http://instance.test/api/published/${link}`, tag ? { headers: { "if-none-match": tag } } : {}));
  const response = await GET(request, { params: Promise.resolve({ token: link }) });
  const text = await response.text();
  return { status: response.status, tag: response.headers.get("etag"), caching: response.headers.get("cache-control"), text, body: text ? JSON.parse(text) : null };
}
/** The link opened once, and the held answer confirmed. */
async function held(link = token): Promise<string> {
  const whole = await open(null, link);
  expect(whole).toMatchObject({ status: 200, caching: "private, no-cache", body: { layers: [{ render: { ok: true } }] } });
  expect(whole.tag).toMatch(/^"[\w-]{43}"$/);
  expect(await open(whole.tag, link)).toMatchObject({ status: 304, tag: whole.tag, caching: "private, no-cache", text: "" });
  return whole.tag!;
}
/** Every statement the engine is given from here on, in whichever process. */
function statements(): string[] {
  const given: string[] = [];
  for (const [of, method] of [[DuckDBConnection.prototype, "run"], [RemoteConnection.prototype, "run"], [DuckDBConnection.prototype, "stream"], [RemoteConnection.prototype, "stream"],
    [RemoteConnection.prototype, "prepare"], [DuckDBConnection.prototype, "runAndReadAll"], [DuckDBConnection.prototype, "extractStatements"]] as const) {
    const original = of[method as "run"] as (...args: unknown[]) => unknown;
    vi.spyOn(of, method as "run").mockImplementation(function (this: DuckDBConnection, ...args: unknown[]) {
      given.push(String(args[0]));
      return original.apply(this, args) as never;
    });
  }
  return given;
}
const unkept = { status: 200, tag: null, caching: "private, no-store" };

describe("an unchanged published map", () => {
  it("is confirmed without a statement given to the engine, however the tag is written", async () => {
    const tag = await held();
    const given = statements();
    for (const written of [tag, `W/${tag}`, `"other", ${tag}`]) expect((await open(written)).status, written).toBe(304);
    expect(given).toEqual([]);
    expect(await open('"other"')).toMatchObject({ status: 200, tag });
    expect(given).not.toEqual([]);
  });

  it("is confirmed from the view held for its freshness bound too", async () => {
    const tag = (await open()).tag;
    const given = statements();
    expect(await open(tag, token, true)).toMatchObject({ status: 304, tag, text: "" });
    expect(await open(null, token, true)).toMatchObject({ status: 200, tag, caching: "private, no-cache" });
    expect(given).toEqual([]);
  });

  it("is confirmed where the names are forgotten, its SQL read and not run", async () => {
    const tag = await held();
    resetPublishCache();
    const given = statements(), render = vi.spyOn(layers, "renderLayer");
    expect(await open(tag)).toMatchObject({ status: 304, tag });
    expect(render).not.toHaveBeenCalled();
    // The renderer asks the engine for a query's columns before all else.
    expect(given.filter((sql) => /^\s*DESCRIBE|ST_GeometryType|ST_AsGeoJSON/.test(sql))).toEqual([]);
    expect(given.length).toBeGreaterThan(0);
  });

  it("stays the same when what changed is not in the answer", async () => {
    const tag = await held();
    run("UPDATE maps SET updated_at = '2030-01-01T00:00:00.000Z' WHERE id = ?", map.id);
    expect((await open(tag)).status).toBe(304);
    const another = await upload(ada, "lakes");
    expect((await open(tag)).status).toBe(304);
    run("UPDATE data_tables SET name = 'ponds' WHERE id = ?", another.id);
    copyFileSync(path.join(directory, tables.roads.file), path.join(directory, tables.parks.file));
    expect((await open(tag)).status).toBe(304);
  });
});

describe("everything a published map is made from moves its tag", () => {
  const widget = { id: "w", type: "formula", layerId: null as string | null, title: "W", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true };
  const setMap = (column: string, value: unknown) => run(`UPDATE maps SET ${column} = ? WHERE id = ?`, value, map.id);
  it.each<[string, () => void | Promise<void>]>([
    ["the map's name", () => setMap("name", "Survey of roads")],
    ["its view", () => setMap("view_zoom", 9)],
    ["its info box", () => setMap("note", JSON.stringify({ title: null, body: "Roads", corner: "top-left" }))],
    ["its basemap", () => setMap("basemap", "light")],
    ["its legend's corner", () => setMap("legend_corner", "top-right")],
    ["its widgets", () => setMap("widgets", JSON.stringify([{ ...widget, layerId: layer.id }]))],
    ["the published theme", () => { publishMap(ada, map.id, { theme: "light" }, revision()); }],
    ["the reader's controls", () => { publishMap(ada, map.id, { viewerControls: { fit: false } as never }, revision()); }],
    ["a layer's SQL", () => edit({ sql: "SELECT * FROM roads WHERE size > 1" })],
    ["a layer's style", () => edit({ style: { ...layer.style, pointRadiusBy: { attribute: "size", domain: [1, 3], range: [2, 8] } } as never })],
    ["a layer's filters", () => edit({ filters: [{ kind: "values", field: "kind", values: ["roads a"] }] as never })],
    ["a layer's published fields", () => edit({ publishedFields: ["size"] })],
    ["another layer", async () => { await layers.createLayer(ada, map.id, { name: "Parks", sql: "SELECT * FROM parks" }, revision()); }],
    ["new data in a dataset", () => { const file = "tables/roads-again.parquet"; copyFileSync(path.join(directory, tables.parks.file), path.join(directory, file)); run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables.roads.id); }],
    ["data replaced on disk under its name", () => { const file = path.join(directory, tables.roads.file); copyFileSync(path.join(directory, tables.parks.file), file); utimesSync(file, 1, 1); }],
    ["another dataset taking the name", () => { run("UPDATE data_tables SET name = 'streets' WHERE id = ?", tables.roads.id); run("UPDATE data_tables SET name = 'roads' WHERE id = ?", tables.parks.id); }],
    ["features drawn per layer", () => { vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "40000"); }],
    ["this instance's basemap", () => { vi.stubEnv("DEZFIL_BASEMAP_URL", "https://maps.example/style.json"); }],
  ])("%s", async (_, change) => {
    const tag = await held();
    await change();
    const again = await open(tag);
    expect(again.status).toBe(200);
    expect(again.tag).toMatch(/^"[\w-]{43}"$/);
    expect(again.tag).not.toBe(tag);
    expect((await open(again.tag)).status).toBe(304);
  });

  it("the timeline docked over a stored filter, and what is asked of it", async () => {
    await edit({ filters: [{ kind: "timerange", field: "at", min: null, max: null }] as never });
    let tag = await held();
    for (const speed of [1, 2]) {
      setMap("timeline", JSON.stringify({ layerId: layer.id, field: "at", speed }));
      const again = await open(tag);
      expect(again).toMatchObject({ status: 200, body: { timeline: { speed } } });
      expect(again.tag).not.toBe(tag);
      tag = await held();
    }
  });

  it("what the published page around the map is made from", async () => {
    let tag = await held();
    for (const change of [
      () => { vi.stubEnv("DEZFIL_OPERATOR_URL", "https://maps.example/imprint"); },
      () => writeStoredSettings({ "newMap.latitude": -33.8688, "newMap.longitude": 151.2093, "newMap.zoom": 9.75 }, metadataDb()),
      () => writeStoredSettings({ "basemaps.light": false }, metadataDb()),
      () => writeStoredSettings({ "publishing.embedding": "off" }, metadataDb()),
    ]) {
      change();
      expect((await open(tag)).status, String(change)).toBe(200);
      tag = await held();
    }
  });
});

describe("the view held for its freshness bound", () => {
  const roadsAgain = () => {
    const file = "tables/roads-again.parquet";
    copyFileSync(path.join(directory, tables.parks.file), path.join(directory, file));
    run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables.roads.id);
  };

  it("answers who names no tag, and never tells the holder of an old one that it stands", async () => {
    const tag = (await open()).tag;
    roadsAgain();
    // Within the bound the held view goes out as it is, under its own tag.
    expect(await open(null, token, true)).toMatchObject({ status: 200, tag });
    const anew = await open(tag, token, true);
    expect(anew).toMatchObject({ status: 200, caching: "private, no-cache" });
    expect(anew.tag).not.toBe(tag);
    expect(anew.text).toContain("parks a");
    // The new view takes the held one's place, for those who name no tag too.
    expect(await open(null, token, true)).toMatchObject({ status: 200, tag: anew.tag, text: anew.text });
    expect(await open(anew.tag, token, true)).toMatchObject({ status: 304, tag: anew.tag });
  });

  it("is sent to who names another tag, nothing drawn, while it is as the map stands", async () => {
    const whole = await open();
    const render = vi.spyOn(layers, "renderLayer"), given = statements();
    expect(await open('"other"', token, true)).toMatchObject({ status: 200, tag: whole.tag, text: whole.text });
    expect(given).toEqual([]);
    // Nor where the names have to be resolved for it first.
    forgetPublications();
    expect(await open('"other"', token, true)).toMatchObject({ status: 200, tag: whole.tag, text: whole.text });
    expect(render).not.toHaveBeenCalled();
  });

  it("without a tag is no view to confirm", async () => {
    await edit({ sql: "SELECT *, random() AS r FROM roads" });
    const drawn = await open();
    expect(drawn).toMatchObject(unkept);
    expect(await open('"other"', token, true)).toMatchObject({ ...unkept, text: drawn.text });
  });
});

describe("a link's answer is that link's alone", () => {
  it("another link to the same map confirms nothing by it", async () => {
    const tag = await held();
    unpublishMap(ada, map.id, revision());
    const next = publish();
    expect(next).not.toBe(token);
    expect(await open(tag, next)).toMatchObject({ status: 200, body: { layers: [{ render: { ok: true } }] } });
    expect((await open(tag, next)).tag).not.toBe(tag);
    // And the first link is gone, whatever its reader holds.
    expect(await open(tag, token)).toMatchObject({ status: 404, tag: null, caching: "private, no-store" });
  });

  it("taken back while the names are resolved, it confirms nothing", async () => {
    const tag = await held();
    resetPublishCache();
    const extract = RemoteConnection.prototype.run;
    let taken = false;
    vi.spyOn(RemoteConnection.prototype, "run").mockImplementation(async function (this: RemoteConnection, ...args) {
      if (!taken) { taken = true; unpublishMap(ada, map.id, revision()); }
      return extract.apply(this, args);
    });
    expect(await open(tag)).toMatchObject({ status: 404, tag: null, caching: "private, no-store" });
    expect(taken).toBe(true);
  });

  it("a paused instance and a source over its rate are refused, whatever they hold", async () => {
    const tag = await held();
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "1");
    expect(await open(tag)).toMatchObject({ status: 503, tag: null, caching: "private, no-store" });
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "");
    // A confirmed answer is charged as any other.
    resetRateLimits(); vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "2");
    expect([(await open(tag)).status, (await open(tag)).status]).toEqual([304, 304]);
    expect(await open(tag)).toMatchObject({ status: 429, tag: null, caching: "private, no-store" });
  });

  it("data the owner no longer reaches is not confirmed", async () => {
    const rails = await upload(bob, "rails");
    shareProject("bob", "Q", [["ada", "viewer"]], [rails.id]);
    await edit({ sql: "SELECT * FROM bob.rails" });
    const tag = await held();
    unfileDataset("Q", rails.id);
    const after = await open(tag);
    expect(after).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: false } }] } });
    expect(after.text).not.toContain("rails a");
  });
});

describe("what goes out without a tag, never kept", () => {
  it("a query that answers otherwise by itself, in any layer shown", async () => {
    for (const sql of ["SELECT * FROM roads WHERE \"at\" < now()", "SELECT *, random() AS r FROM roads", "SELECT * FROM roads USING SAMPLE 2 ROWS",
      // The link lists the catalogue only where the map names all there is.
      "SELECT r.* FROM roads r, (SELECT count(*) FROM information_schema.tables) WHERE EXISTS (SELECT 1 FROM parks)"]) {
      await edit({ sql });
      expect(await open(), sql).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: true } }] } });
      expect(await open(null, token, true), sql).toMatchObject(unkept);
    }
    // Hidden, it is not in the answer.
    await layers.createLayer(ada, map.id, { name: "Parks", sql: "SELECT * FROM parks" }, revision());
    await edit({ sql: "SELECT *, random() AS r FROM roads" });
    expect(await open()).toMatchObject(unkept);
    await edit({ visible: false });
    await held();
  });

  it("a filter on a column named like a clock, which reads the clock once the column is gone", async () => {
    const filters = JSON.stringify([{ kind: "timerange", field: "current_date", min: "2000-01-01", max: null }]);
    // Cells are made on the server, and the filter runs in the engine there.
    run("UPDATE layers SET filters = ?, viz = ? WHERE id = ?", filters, JSON.stringify({ type: "hexbin", cellKm: 1, aggregate: { fn: "count" } }), layer.id);
    expect(await open()).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: true } }] } });
    // Features go to the browser with the filter, which has no such column.
    run("UPDATE layers SET filters = ?, viz = ? WHERE id = ?", filters, JSON.stringify({ type: "points" }), layer.id);
    expect(await open()).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: false } }] } });
  });

  it("a layer that cannot be drawn", async () => {
    run("UPDATE data_tables SET name = 'gone' WHERE id = ?", tables.roads.id);
    expect(await open()).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: false } }] } });
  });

  it("a layer refused once it was drawn", async () => {
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "1");
    const ask = DuckDBConnection.prototype.runAndReadAll;
    vi.spyOn(DuckDBConnection.prototype, "runAndReadAll").mockImplementation(async function (this: DuckDBConnection, ...args) {
      const answer = await ask.apply(this, args);
      if (String(args[0]).includes("duckdb_functions()")) await new Promise((resolve) => setTimeout(resolve, 1200));
      return answer;
    });
    await edit({ sql: "SELECT *, size + 1 AS next FROM roads" });
    expect(await open()).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: false, error: { code: "query_timeout" } } }] } });
  });

  it("a timeline that failed", async () => {
    await edit({ filters: [{ kind: "timerange", field: "at", min: null, max: null }] as never });
    run("UPDATE maps SET timeline = ? WHERE id = ?", JSON.stringify({ layerId: layer.id, field: "at", speed: 1 }), map.id);
    const failing = vi.spyOn(layers, "layerFieldStats").mockRejectedValue(new Error("engine"));
    expect(await open()).toMatchObject({ ...unkept, body: { timeline: null } });
    failing.mockRestore();
    expect((await open()).body!.timeline).not.toBeNull();
    await held();
  });

  it("a map whose data changed under its drawing", async () => {
    await held();
    const file = path.join(directory, tables.roads.file), stream = RemoteConnection.prototype.stream;
    const spy = vi.spyOn(RemoteConnection.prototype, "stream").mockImplementationOnce(async function (this: RemoteConnection, ...args) {
      utimesSync(file, 5, 5);
      return stream.apply(this, args);
    });
    expect(await open()).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: true } }] } });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
    await held();
  });
});

describe("a layer drawn from tiles", () => {
  const tiled = (answer: object) => vi.spyOn(tileRender, "tiledRender").mockImplementation(async (drawn) => ({ layerId: drawn.id, ok: true, mode: "tiled", featureCount: 3, geometryType: "POINT", publishedFields: [], ...answer }) as never);
  async function archive(builtAt: string) {
    const stored = getMap(map.id)!, inputs = datasetInputs([tables.roads.id]);
    ensureTileDirs();
    await writeFile(tileArchivePath(layer.id), "archive");
    seedReadyTiles(layer.id, { featureCount: 3, builtAt, fingerprint: tileFingerprint(layer.sql, [],
      publishedFieldsSignature(getLayer(layer.id)!, { timeline: stored.timeline, widgets: stored.widgets, widgetsPublished: stored.widgetsPublished }), inputs) }, inputs);
  }
  beforeEach(() => { vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "1"); });

  it("is not kept while its tiles are prepared", async () => {
    tiled({ tiles: { state: "building" } });
    expect(await open()).toMatchObject({ ...unkept, body: { layers: [{ render: { tiles: { state: "building" } } }] } });
  });

  it("is confirmed while its archive stands, and comes anew with the next one", async () => {
    tiled({ tiles: { state: "ready", url: `/api/layers/${layer.id}/tiles/{z}/{x}/{y}?v=1` } });
    await archive("2026-07-14T12:00:00.000Z");
    const tag = await held();
    await archive("2026-07-15T12:00:00.000Z");
    const again = await open(tag);
    expect(again.status).toBe(200); expect(again.tag).not.toBe(tag);
    await rm(tileArchivePath(layer.id));
    expect((await open(again.tag)).status).toBe(200);
  });

  it("is not kept where its query answers otherwise by itself", async () => {
    tiled({ tiles: { state: "ready", url: `/api/layers/${layer.id}/tiles/{z}/{x}/{y}?v=1` } });
    await edit({ sql: "SELECT *, random() AS r FROM roads" });
    expect(await open()).toMatchObject({ ...unkept, body: { layers: [{ render: { ok: true, mode: "tiled" } }] } });
  });
});
