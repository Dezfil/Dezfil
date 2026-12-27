import { copyFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DuckDBConnection } from "@duckdb/node-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as readView } from "@/app/api/published/[token]/route";
import { GET, HEAD, POST } from "@/app/api/published/[token]/widget-values/route";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { RemoteConnection } from "@/lib/engine/remote";
import { ingestFile } from "@/lib/ingest/ingest";
import * as layers from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { Layer, MapRecord } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { DataTable } from "@/lib/metadata/tables";
import { forgetVerdicts } from "@/lib/query/settled-sql";
import { testAccountScope } from "@/lib/test-support/accounts";
import type { WidgetValues } from "@/lib/widget-service";
import { publishMap, resetPublishCache, unpublishMap } from "./publish-service";
import { resetRateLimits } from "./rate-limit";

/**
 * The numbers on a published map's cards as the map opens: they go out under
 * a tag of the map's state, are confirmed without a query, and are never kept
 * where they come out otherwise by themselves.
 *
 * Ada's map draws her `roads`. Its `parks` layer is hidden, and one card
 * counts there: the view has no row of it, and the numbers do.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, ada: AccountScope, map: MapRecord, roads: Layer, parks: Layer, token: string;
let tables: Record<string, DataTable>;

const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
const run = (sql: string, ...values: unknown[]) => { expect(metadataDb().prepare(sql).run(...values).changes).toBe(1); };
const setMap = (column: string, value: unknown) => run(`UPDATE maps SET ${column} = ? WHERE id = ?`, value === null ? null : JSON.stringify(value), map.id);
const edit = (layer: Layer, fields: Parameters<typeof layers.updateLayer>[2]) => layers.updateLayer(ada, layer.id, fields, revision());
const card = (id: string, layerId: string, over: object = {}) =>
  ({ id, type: "formula", layerId, title: id, field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true, ...over });
async function upload(name: string, rows: number): Promise<DataTable> {
  const file = path.join(directory, `${name}.csv`);
  await writeFile(file, "kind,size,at,lon,lat\n" + Array.from({ length: rows }, (_, i) => `${name} ${i % 2},${i},20${20 + i}-01-01,${i},2\n`).join(""));
  return ingestFile(ada, file, `${name}.csv`);
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "opening-numbers-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits();
  ada = testAccountScope(undefined, "ada");
  tables = { roads: await upload("roads", 3), parks: await upload("parks", 5), lakes: await upload("lakes", 7) };
  map = createMap(ada, "Survey");
  roads = await layers.createLayer(ada, map.id, { name: "Roads", sql: "SELECT * FROM roads" }, revision());
  parks = await layers.createLayer(ada, map.id, { name: "Parks", sql: "SELECT * FROM parks" }, revision());
  await edit(parks, { visible: false });
  setMap("widgets", [card("roads", roads.id), card("parks", parks.id)]);
  token = publishMap(ada, map.id, {}, revision()).token;
});
afterEach(async () => {
  vi.restoreAllMocks();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

type Handler = (request: Request, context: { params: Promise<{ token: string }> }) => Promise<Response>;
async function ask(handler: Handler, address: string, init: RequestInit = {}) {
  const response = await handler(socketRequest(new Request(`http://instance.test/api/published/${token}${address}`, init)), { params: Promise.resolve({ token }) });
  const text = await response.text();
  return { status: response.status, tag: response.headers.get("etag"), caching: response.headers.get("cache-control"), text };
}
const named = (tag?: string | null): RequestInit => (tag ? { headers: { "if-none-match": tag } } : {});
const open = (tag?: string | null) => ask(GET, "/widget-values", named(tag));
const view = (tag?: string | null) => ask(readView, "", named(tag));
const under = (body: object, tag?: string | null) => ask(POST, "/widget-values", { method: "POST", body: JSON.stringify(body), ...named(tag) });
const values = (answer: { text: string }) => Object.fromEntries((JSON.parse(answer.text) as WidgetValues).widgets.map((w) => [w.id, "value" in w ? w.value : "error" in w ? w.errorCode : w.type]));
/** The numbers read once, and the held answer confirmed. */
async function held(): Promise<string> {
  const whole = await open();
  expect(whole).toMatchObject({ status: 200, caching: "private, no-cache" });
  expect(whole.tag).toMatch(/^"[\w-]{43}\.numbers"$/);
  expect(await open(whole.tag)).toEqual({ status: 304, tag: whole.tag, caching: "private, no-cache", text: "" });
  return whole.tag!;
}
/** Every statement the engine is given from here on. */
function statements(): string[] {
  const given: string[] = [];
  for (const [of, method] of [[RemoteConnection.prototype, "run"], [RemoteConnection.prototype, "stream"], [RemoteConnection.prototype, "prepare"],
    [DuckDBConnection.prototype, "run"], [DuckDBConnection.prototype, "runAndReadAll"], [DuckDBConnection.prototype, "extractStatements"]] as const) {
    const original = of[method as "run"] as (...args: unknown[]) => unknown;
    vi.spyOn(of, method as "run").mockImplementation(function (this: DuckDBConnection, ...args: unknown[]) {
      given.push(String(args[0]));
      return original.apply(this, args) as never;
    });
  }
  return given;
}
const unkept = { status: 200, tag: null, caching: "private, no-store" };

describe("the numbers a published map opens with", () => {
  it("are those of a reader who has chosen nothing, under the state of the view", async () => {
    const whole = await open();
    expect(values(whole)).toEqual({ roads: 3, parks: 5 });
    expect(whole.text).toBe((await under({})).text);
    expect(whole.tag).toBe((await view()).tag!.replace(/"$/, '.numbers"'));
  });

  it("are confirmed without a statement given to the engine", async () => {
    const tag = await held();
    const given = statements();
    for (const written of [tag, `W/${tag}`, `"other", ${tag}`]) expect((await open(written)).status, written).toBe(304);
    expect(given).toEqual([]);
    expect(await open('"other"')).toMatchObject({ status: 200, tag });
    expect(given).not.toEqual([]);
  });

  it("are confirmed to their holder after a restart too, once they were judged again", async () => {
    const tag = await held();
    forgetVerdicts();
    expect(await open(tag)).toEqual({ status: 304, tag, caching: "private, no-cache", text: "" });
    const given = statements();
    expect((await open(tag)).status).toBe(304);
    expect(given).toEqual([]);
  });

  it("have each query's SQL judged once, however many read them", async () => {
    await edit(parks, { sql: "SELECT *, split_part(kind, ' ', 1) AS first FROM parks" });
    await edit(roads, { sql: "SELECT *, date_add(DATE '2020-01-01', INTERVAL 1 DAY) AS day FROM roads" });
    const given = statements(), judged = () => given.splice(0).filter((sql) => sql.includes("duckdb_functions()")).length;
    expect((await open()).tag).not.toBeNull();
    expect(judged()).toBeGreaterThan(0);
    expect((await open()).tag).not.toBeNull();
    expect(judged()).toBe(0);
    await edit(parks, { sql: "SELECT *, lower(kind) AS low FROM parks" });
    expect((await open()).tag).not.toBeNull();
    expect(judged()).toBeGreaterThan(0);
  });

  it("answer HEAD as GET, without the body", async () => {
    const tag = await held();
    expect(await ask(HEAD, "/widget-values", { method: "HEAD" })).toEqual({ status: 200, tag, caching: "private, no-cache", text: "" });
    expect(await ask(HEAD, "/widget-values", { method: "HEAD", ...named(tag) })).toEqual({ status: 304, tag, caching: "private, no-cache", text: "" });
  });

  it("are not confirmed by the view's tag, nor the view by theirs", async () => {
    const numbers = await held(), whole = (await view()).tag;
    expect((await open(whole)).status).toBe(200);
    expect((await view(numbers)).status).toBe(200);
  });

  it("read under a filter or a window are never kept, whatever tag the reader names", async () => {
    setMap("widgets", [card("roads", roads.id), card("kinds", roads.id, { type: "category", field: "kind" })]);
    const tag = await held();
    expect(await under({}, tag)).toMatchObject(unkept);
    const chosen = await under({ selections: [{ widgetId: "kinds", kind: "exclude", values: ["roads 0"] }] }, tag);
    expect(chosen).toMatchObject(unkept);
    expect(values(chosen)).toMatchObject({ roads: 1 });
    expect(await under({ timeline: { min: null, max: null } }, tag)).toMatchObject(unkept);
  });
});

describe("what changes the numbers moves their tag, and the view's with it", () => {
  it.each<[string, () => unknown, object]>([
    ["new data under a card on a hidden layer", () => {
      const file = "tables/parks-again.parquet";
      copyFileSync(path.join(directory, tables.lakes.file), path.join(directory, file));
      run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables.parks.id);
    }, { roads: 3, parks: 7 }],
    ["a hidden layer's SQL", () => edit(parks, { sql: "SELECT * FROM parks WHERE size > 1" }), { roads: 3, parks: 3 }],
    ["a hidden layer's filters", () => edit(parks, { filters: [{ kind: "values", field: "kind", values: ["parks 1"] }] as never }), { roads: 3, parks: 2 }],
    ["a card", () => setMap("widgets", [card("roads", roads.id, { field: "size", agg: "max" }), card("parks", parks.id)]), { roads: 2, parks: 5 }],
  ])("%s", async (_, change, after) => {
    const tag = await held(), whole = (await view()).tag;
    await change();
    const again = await open(tag);
    expect(again).toMatchObject({ status: 200, caching: "private, no-cache" });
    expect(values(again)).toEqual(after);
    expect(again.tag).not.toBe(tag);
    // One question to the view tells of the numbers too, at once.
    expect((await view(whole)).status).toBe(200);
    await held();
  });
});

describe("what goes out without a tag, never kept", () => {
  it("a card on a hidden layer whose SQL answers otherwise by itself, while the view stands", async () => {
    for (const sql of ["SELECT * FROM parks WHERE \"at\" < now()", "SELECT * FROM parks WHERE random() < 2", "SELECT * FROM parks USING SAMPLE 2 ROWS",
      "SELECT p.* FROM parks p, (SELECT count(*) FROM information_schema.tables)"]) {
      await edit(parks, { sql });
      expect(await open(), sql).toMatchObject(unkept);
      const whole = await view();
      expect(whole, sql).toMatchObject({ status: 200, caching: "private, no-cache" });
      expect((await view(whole.tag)).status, sql).toBe(304);
    }
  });

  it("a card or a filter on a column named like a clock, which reads the clock once the column is gone", async () => {
    // Quoted or not, the engine takes such a name for its clock where the query has no column of it.
    for (const cards of [[card("day", parks.id, { type: "category", field: "current_date" })],
      [card("day", parks.id, { type: "category", field: "kind", agg: "max", aggField: "current_timestamp" })],
      [card("day", parks.id, { field: "Localtimestamp", agg: "max" })]]) {
      setMap("widgets", cards);
      expect((await open()).tag, JSON.stringify(cards)).toBeNull();
    }
    setMap("widgets", [card("parks", parks.id)]);
    await held();
    run("UPDATE layers SET filters = ? WHERE id = ?", JSON.stringify([{ kind: "timerange", field: "current_date", min: "2000-01-01", max: null }]), parks.id);
    const filtered = await open();
    expect(filtered).toMatchObject(unkept);
    expect(values(filtered)).toEqual({ parks: 5 });
  });

  it("even to who names the tag they would have", async () => {
    await edit(parks, { sql: "SELECT * FROM parks WHERE random() < 2" });
    const named = () => view().then(({ tag }) => tag!.replace(/"$/, '.numbers"'));
    // Asked before any reader had the numbers, and after.
    for (let i = 0; i < 2; i++) expect(await open(await named())).toMatchObject(unkept);
    setMap("widgets", [card("day", roads.id, { type: "category", field: "current_date" })]);
    for (let i = 0; i < 2; i++) expect(await open(await named())).toMatchObject(unkept);
  });

  it("but not for a layer that no card shown counts on", async () => {
    await edit(parks, { sql: "SELECT * FROM parks WHERE random() < 2" });
    expect(await open()).toMatchObject(unkept);
    setMap("widgets", [card("roads", roads.id), card("parks", parks.id, { visible: false })]);
    await held();
  });

  it("a card that failed, unlike one whose layer is gone", async () => {
    setMap("widgets", [card("roads", roads.id, { field: "gone", agg: "sum" })]);
    const failed = await open();
    expect(failed).toMatchObject(unkept);
    expect(values(failed)).toEqual({ roads: "sql_error" });
    expect(failed.text).not.toMatch(/Binder|LINE/);
    setMap("widgets", [card("roads", roads.id), card("lost", "no-such-layer")]);
    await held();
  });

  it("numbers whose data changed while they were counted", async () => {
    await held();
    const count = DuckDBConnection.prototype.runAndReadAll;
    let changed = false;
    vi.spyOn(DuckDBConnection.prototype, "runAndReadAll").mockImplementation(async function (this: DuckDBConnection, ...args) {
      const answer = await count.apply(this, args);
      if (!changed && String(args[0]).includes("count(*)")) {
        changed = true;
        const file = "tables/roads-again.parquet";
        copyFileSync(path.join(directory, tables.lakes.file), path.join(directory, file));
        run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables.roads.id);
      }
      return answer;
    });
    expect(await open()).toMatchObject(unkept);
    expect(changed).toBe(true);
    expect(values(await open())).toEqual({ roads: 7, parks: 5 });
    await held();
  });
});

describe("a link that shows no numbers", () => {
  const refused = { tag: null, caching: "private, no-store" };
  it("is refused whatever its reader holds: taken back, without cards, paused, or asked too often", async () => {
    const tag = await held();
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "1");
    expect(await open(tag)).toMatchObject({ status: 503, ...refused });
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "");
    resetRateLimits(); vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "1");
    expect([(await open(tag)).status, await open(tag)]).toMatchObject([304, { status: 429, ...refused }]);
    resetRateLimits(); vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "60");
    run("UPDATE maps SET widgets_published = 0 WHERE id = ?", map.id);
    expect(await open(tag)).toMatchObject({ status: 404, ...refused });
    run("UPDATE maps SET widgets_published = 1 WHERE id = ?", map.id);
    expect((await open(tag)).status).toBe(304);
    unpublishMap(ada, map.id, revision());
    expect(await open(tag)).toMatchObject({ status: 404, ...refused });
  });
});
