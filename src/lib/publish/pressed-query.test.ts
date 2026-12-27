import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountScope } from "@/lib/auth/scope";
import { ApiError } from "@/lib/api/errors";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import * as layers from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { MapRecord } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { inflightSettled, readsUnderWay, trackInflight } from "@/lib/query/inflight";
import { testAccountScope } from "@/lib/test-support/accounts";
import * as widgetService from "@/lib/widget-service";
import { openingNumbers } from "./opening-numbers";
import { getPublishedAnswer, publishMap, resetPublishCache } from "./publish-service";
import { viewIn } from "./publication-resolution";

/**
 * A published map's layer that the engine refused memory. Where other queries
 * ran beside it, it is asked once more after them, and what is refused beside
 * others again is held for three seconds only. Where nothing did, the layer is
 * too large: it is asked once, and the map goes out and is held with that said,
 * as before.
 *
 * The refusals are put in place of the engine's, by layer.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, ada: AccountScope, map: MapRecord, token: string;
const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
const MEMORY = "query_memory_exceeded";

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "pressed-query-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetPublishCache();
  ada = testAccountScope(undefined, "ada");
  const file = path.join(directory, "roads.csv");
  await writeFile(file, "kind,at,lon,lat\nroads a,2020-01-01,1,2\nroads b,2021-01-01,3,4\n");
  await ingestFile(ada, file, "roads.csv");
  map = createMap(ada, "Survey");
  await layers.createLayer(ada, map.id, { name: "one", sql: "SELECT * FROM roads" }, revision());
  token = publishMap(ada, map.id, {}, revision()).token;
  await read(0);
  resetHeld();
});
const others: (() => void)[] = [];
afterEach(async () => {
  // A case that failed leaves no query under way for the next one.
  for (const done of others.splice(0)) done();
  vi.restoreAllMocks();
  await inflightSettled();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});
let clock = 1_000_000;
const resetHeld = () => { clock += 600_000; };
/** What a case takes to run adds nothing to the moment it names. */
const stopTheClock = () => { vi.spyOn(Date, "now").mockReturnValue(Date.now()); };
async function read(after = 0) {
  const answer = await getPublishedAnswer(token, clock + after, null);
  return { tag: answer!.tag, layers: viewIn(answer)!.layers.map(({ name, render }) => [name, render.ok ? "drawn" : render.error!.code]) };
}

/** Refuses a layer as many times as asked, each time after a query's while,
 * and notes who is asked, beside how many. */
function refuse(times: Record<string, number>, code = MEMORY) {
  const asked: [string, number][] = [], render = layers.renderLayer, left = { ...times };
  vi.spyOn(layers, "renderLayer").mockImplementation((scope, layer, signal, opts) => {
    asked.push([layer.name, readsUnderWay()]);
    if (!left[layer.name]) return render(scope, layer, signal, opts);
    left[layer.name]--;
    return trackInflight(new Promise((resolve) => setTimeout(() => resolve({ layerId: layer.id, ok: false, error: { code, message: "No." } }), 20)));
  });
  return asked;
}
/** Another query, of somebody else, until it is let go. */
function another() {
  const query = Promise.withResolvers<void>();
  void trackInflight(query.promise);
  others.push(query.resolve);
  return query.resolve;
}

describe("a layer refused memory", () => {
  it("beside another query is asked again after it, and the map goes out whole under its tag", async () => {
    const asked = refuse({ one: 1 }), done = another();
    const reading = read();
    await vi.waitFor(() => { expect(readsUnderWay()).toBe(1); });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked).toEqual([["one", 1]]);
    done();
    expect(await reading).toEqual({ tag: expect.any(String), layers: [["one", "drawn"]] });
    expect(asked).toEqual([["one", 1], ["one", 0]]);
  });

  it("with nothing beside it is asked once, and the map is held with that said", async () => {
    const asked = refuse({ one: 9 });
    for (const after of [0, 1000]) expect(await read(after)).toEqual({ tag: null, layers: [["one", MEMORY]] });
    expect(asked).toEqual([["one", 0]]);
  });

  it.each([false, true])("beside the map's own layers is asked again by itself, one after another (another query meanwhile: %s)", async (meanwhile) => {
    await layers.createLayer(ada, map.id, { name: "two", sql: "SELECT * FROM roads" }, revision());
    const asked = refuse({ one: 1, two: 1 }), done = meanwhile ? another() : () => {}, reading = read();
    await new Promise((resolve) => setTimeout(resolve, 60));
    done();
    expect(await reading).toEqual({ tag: expect.any(String), layers: expect.arrayContaining([["one", "drawn"], ["two", "drawn"]]) });
    // Both are refused in the same moment, and neither meets the other again.
    expect(asked).toHaveLength(4);
    expect(new Set(asked.slice(2).map(([name]) => name)).size).toBe(2);
    expect(asked.slice(2).map(([, beside]) => beside)).toEqual([0, 0]);
  });

  it.each(["stays the same", "moves by itself"])("beside others both times goes out as it is, and is asked for again three seconds later, where the rest of the map %s", async (rest) => {
    await layers.createLayer(ada, map.id, { name: "rest", sql: rest === "moves by itself" ? "SELECT *, random() AS r FROM roads" : "SELECT * FROM roads" }, revision());
    await read();
    resetHeld();
    stopTheClock();
    const asked = refuse({ one: 2 }), done = another();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let over = false;
      const readers = [read(), read(), read()], all = Promise.all(readers).finally(() => { over = true; });
      // The rest is really drawn, within a time that this clock measures too.
      while (asked.length < 2 || readsUnderWay() > 2) await new Promise((resolve) => setImmediate(resolve));
      while (!over) await vi.advanceTimersByTimeAsync(1000);
      // Those who waited have it from one drawing.
      for (const answer of await all) expect(answer).toEqual({ tag: null, layers: [["one", MEMORY], ["rest", "drawn"]] });
    } finally { vi.useRealTimers(); }
    const ones = () => asked.filter(([name]) => name === "one").length;
    expect(ones()).toBe(2);
    done();
    expect(await read(2999)).toEqual({ tag: null, layers: [["one", MEMORY], ["rest", "drawn"]] });
    expect(ones()).toBe(2);
    // The page asks again by itself after four at the least.
    expect(await read(3000)).toMatchObject({ layers: [["one", "drawn"], ["rest", "drawn"]] });
    expect(ones()).toBe(3);
  });

  it("beside others both times is not sent in place of the whole map to who holds that", async () => {
    stopTheClock();
    const whole = await getPublishedAnswer(token, clock, null);
    resetHeld();
    refuse({ one: 2 });
    const done = another();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let over = false;
      const reading = read().finally(() => { over = true; });
      while (!over) await vi.advanceTimersByTimeAsync(1000);
      expect((await reading).layers).toEqual([["one", MEMORY]]);
    } finally { vi.useRealTimers(); }
    done();
    const asks = (holds: string) => getPublishedAnswer(token, clock + 1000, (tag) => tag === holds);
    expect(await asks(whole!.tag!)).toEqual({ json: null, tag: whole!.tag });
    // Another tag says nothing of this map: its holder has what is held here.
    expect(await asks('"another"')).toMatchObject({ json: expect.any(Buffer), tag: null });
  });

  it.each([["hidden", "UPDATE layers SET visible = 0 WHERE name = 'one'"], ["deleted", "DELETE FROM layers WHERE name = 'one'"]])("and %s by the owner before it is asked again leaves those who wait the map as it is now", async (_, change) => {
    await layers.createLayer(ada, map.id, { name: "two", sql: "SELECT * FROM roads" }, revision());
    const asked = refuse({ one: 1 }), done = another(), readers = [read(), read(), read()];
    await vi.waitFor(() => { expect(asked).toHaveLength(2); expect(readsUnderWay()).toBe(1); });
    metadataDb().exec(change);
    done();
    for (const reader of readers) expect(await reader).toEqual({ tag: expect.any(String), layers: [["two", "drawn"]] });
  });

  it("waits for the others no longer than ten seconds, however many layers wait", async () => {
    for (const name of ["two", "three", "four", "five"]) await layers.createLayer(ada, map.id, { name, sql: "SELECT * FROM roads" }, revision());
    // The names of the new layers are resolved before the clock is stopped.
    await read();
    resetHeld();
    const asked = refuse({ one: 2, two: 2, three: 2, four: 2, five: 2 }), done = another();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let waited = 0;
    try {
      let over = false;
      const reading = read().finally(() => { over = true; });
      while (!over) { await vi.advanceTimersByTimeAsync(100); waited += 100; }
      expect((await reading).layers.map(([, how]) => how)).toEqual(Array(5).fill(MEMORY));
    } finally { vi.useRealTimers(); }
    done();
    expect(asked).toHaveLength(10);
    expect(waited).toBeGreaterThan(10_000);
    expect(waited).toBeLessThan(12_000);
  });

  it("is not asked again once its reader has left", async () => {
    const asked = refuse({ one: 1 }), done = another(), reader = new AbortController();
    const reading = getPublishedAnswer(token, clock, null, reader.signal);
    await vi.waitFor(() => { expect(asked).toHaveLength(1); });
    reader.abort();
    await expect(reading).rejects.toThrow("abandoned");
    done();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(asked).toHaveLength(1);
    expect(await read()).toMatchObject({ layers: [["one", "drawn"]] });
  });
});

it("a layer out of time beside others is not asked again, and held no longer", async () => {
  stopTheClock();
  const asked = refuse({ one: 1 }, "query_timeout"), done = another();
  expect(await read()).toEqual({ tag: null, layers: [["one", "query_timeout"]] });
  expect(asked).toHaveLength(1);
  done();
  expect(await read(3000)).toEqual({ tag: expect.any(String), layers: [["one", "drawn"]] });
});

it("a layer refused for another reason is asked once and held, whatever runs beside it", async () => {
  const asked = refuse({ one: 9 }, "sql_error"), done = another();
  for (const after of [0, 1000]) expect(await read(after)).toEqual({ tag: null, layers: [["one", "sql_error"]] });
  expect(asked).toHaveLength(1);
  done();
});

it("the numbers of the cards refused memory beside another query are counted again too", async () => {
  const { id } = metadataDb().prepare("SELECT id FROM layers WHERE map_id = ?").get(map.id) as { id: string };
  metadataDb().prepare("UPDATE maps SET widgets = ? WHERE id = ?").run(JSON.stringify([{ id: "w", type: "formula", layerId: id, title: "W", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }]), map.id);
  const count = widgetService.computeWidgetValues, done = another();
  let asked = 0;
  vi.spyOn(widgetService, "computeWidgetValues").mockImplementation(async (...args) => {
    if (asked++ === 0) { setTimeout(done, 30); throw new ApiError(MEMORY, "No.", 400); }
    expect(readsUnderWay()).toBe(0);
    return count(...args);
  });
  const numbers = await openingNumbers(token, null);
  expect(numbers!.tag).not.toBeNull();
  expect(numbers!.values!.widgets).toMatchObject([{ id: "w", value: 2 }]);
  expect(asked).toBe(2);
});

it("the timeline refused memory beside another query is asked again too", async () => {
  const [layer] = metadataDb().prepare("SELECT id FROM layers WHERE map_id = ?").all(map.id) as { id: string }[];
  metadataDb().prepare("UPDATE layers SET filters = ? WHERE id = ?").run(JSON.stringify([{ kind: "timerange", field: "at", min: null, max: null }]), layer.id);
  metadataDb().prepare("UPDATE maps SET timeline = ? WHERE id = ?").run(JSON.stringify({ layerId: layer.id, field: "at", speed: 1 }), map.id);
  const stats = layers.layerFieldStats, done = another();
  let asked = 0;
  vi.spyOn(layers, "layerFieldStats").mockImplementation(async (...args) => {
    if (asked++ === 0) { setTimeout(done, 30); throw new ApiError(MEMORY, "No.", 400); }
    expect(readsUnderWay()).toBe(0);
    return stats(...args);
  });
  const answer = await getPublishedAnswer(token, clock, null);
  expect(answer!.tag).not.toBeNull();
  expect(viewIn(answer)!.timeline).toMatchObject({ field: "at" });
  expect(asked).toBe(2);
});
