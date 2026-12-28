import { copyFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/published/[token]/route";
import { GET as readNumbers } from "@/app/api/published/[token]/widget-values/route";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import * as layers from "@/lib/layer-service";
import { createMap, removeMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { Layer, MapRecord } from "@/lib/metadata/maps";
import { throughTransferGate } from "@/lib/metadata/ownership-transfer";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { DataTable } from "@/lib/metadata/tables";
import * as bounded from "@/lib/query/bounded";
import { writeStoredSettings } from "@/lib/settings/store";
import { testAccountScope } from "@/lib/test-support/accounts";
import * as widgetService from "@/lib/widget-service";
import { invalidatePublishedToken } from "./publication-resolution";
import { getPublishedView, publishMap, resetPublishCache, unpublishMap } from "./publish-service";
import { resetRateLimits } from "./rate-limit";
import { sharedDrawingsForTests } from "./shared-drawing";

/**
 * Readers who ask for the same state of a published map at the same time are
 * answered from one drawing. Each case holds that drawing open, so what comes
 * meanwhile comes meanwhile for certain, and lets it go on when all is said.
 *
 * Ada's map draws her `roads` and counts them on a card.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, ada: AccountScope, map: MapRecord, layer: Layer, token: string;
let tables: Record<string, DataTable>;

const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
const run = (sql: string, ...values: unknown[]) => { expect(metadataDb().prepare(sql).run(...values).changes).toBe(1); };
const edit = async (fields: Parameters<typeof layers.updateLayer>[2]) => { layer = await layers.updateLayer(ada, layer.id, fields, revision()); };
async function upload(name: string): Promise<DataTable> {
  const file = path.join(directory, `${name}.csv`);
  await writeFile(file, `kind,size,lon,lat\n${name} a,1,1,2\n${name} b,2,3,4\n`);
  return ingestFile(ada, file, `${name}.csv`);
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "shared-drawing-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "1000");
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits();
  ada = testAccountScope(undefined, "ada");
  tables = { roads: await upload("roads"), parks: await upload("parks") };
  map = createMap(ada, "Survey");
  layer = await layers.createLayer(ada, map.id, { name: "Roads", sql: "SELECT * FROM roads" }, revision());
  run("UPDATE maps SET widgets = ? WHERE id = ?", JSON.stringify([{ id: "w", type: "formula", layerId: layer.id, title: "W", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }]), map.id);
  token = publishMap(ada, map.id, {}, revision()).token;
});
const gates: PromiseWithResolvers<void>[] = [];
afterEach(async () => {
  // A case that failed leaves no drawing open for the next one.
  for (const gate of gates.splice(0)) gate.resolve();
  await vi.waitFor(() => { expect(sharedDrawingsForTests()).toEqual([]); });
  vi.restoreAllMocks();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

interface Answer { status: number; tag: string | null; caching: string | null; text: string }
type Route = (request: Request, context: { params: Promise<{ token: string }> }) => Promise<Response>;
const lanes: Record<string, { route: Route; address: string; whole: string }> = {
  "the view": { route: GET, address: "", whole: "roads a" },
  "the numbers": { route: readNumbers, address: "/widget-values", whole: '"value":2' },
};
async function ask(signal?: AbortSignal, lane = "the view"): Promise<Answer> {
  const { route, address } = lanes[lane];
  const request = socketRequest(new Request(`http://instance.test/api/published/${token}${address}`, { signal }));
  const response = await route(request, { params: Promise.resolve({ token }) });
  return { status: response.status, tag: response.headers.get("etag"), caching: response.headers.get("cache-control"), text: await response.text() };
}
const many = (count: number, lane?: string) => Array.from({ length: count }, () => ask(undefined, lane));

/** Holds every drawing open once it has read the map: `begun` is how many
 * there were, and `read` waits until so many have. */
function hold() {
  const signals: (AbortSignal | undefined)[] = [], gate = Promise.withResolvers<void>();
  gates.push(gate);
  let read = 0;
  const heldOpen = async <T>(signal: AbortSignal | undefined, draw: () => Promise<T>): Promise<T> => {
    signals.push(signal);
    try { return await draw(); } finally {
      read++;
      await Promise.race([gate.promise, new Promise((resolve) => signal?.addEventListener("abort", resolve))]);
    }
  };
  const render = layers.renderLayer, count = widgetService.computeWidgetValues;
  vi.spyOn(layers, "renderLayer").mockImplementation((scope, drawn, signal, opts) => heldOpen(signal, () => render(scope, drawn, signal, opts)));
  vi.spyOn(widgetService, "computeWidgetValues").mockImplementation((...args) => heldOpen(args[5], () => count(...args)));
  return {
    signals, begun: () => signals.length, go: () => gate.resolve(),
    read: (drawings: number) => vi.waitFor(() => { expect(read).toBe(drawings); }, { timeout: 10_000, interval: 5 }),
    /** So many readers wait for the drawings under way. */
    waiting: (readers: number) => vi.waitFor(() => { expect(sharedDrawingsForTests().reduce((sum, [, n]) => sum + n, 0)).toBe(readers); }, { timeout: 10_000, interval: 5 }),
  };
}
const gone = { status: 404, tag: null, caching: "private, no-store" };

describe.each(Object.keys(lanes))("many readers of %s at the same time", (lane) => {
  const { whole } = lanes[lane];

  it("are answered whole and alike, from one drawing", async () => {
    await ask(undefined, lane);
    invalidatePublishedToken(token);
    const drawing = hold(), readers = many(200, lane);
    await drawing.waiting(200);
    await drawing.read(1);
    drawing.go();
    const answers = await Promise.all(readers);
    expect(drawing.begun()).toBe(1);
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]).toMatchObject({ status: 200, caching: "private, no-cache" });
    expect(answers[0].text).toContain(whole);
    expect(answers[0].tag).not.toBeNull();
    expect(sharedDrawingsForTests()).toEqual([]);
  });

  it("have the map's names resolved once for all of them", async () => {
    const asked = vi.spyOn(bounded, "boundedEvaluation"), readers = many(50, lane);
    // The engine's first word comes later than this.
    await new Promise((resolve) => setImmediate(resolve));
    expect(sharedDrawingsForTests()).toEqual([[expect.stringMatching(/^names /), 50]]);
    // Another query may end the engine under it.
    expect(asked.mock.calls.map(([, options]) => options)).toEqual([expect.objectContaining({ again: true })]);
    for (const answer of await Promise.all(readers)) expect(answer.text).toContain(whole);
  });

  it.each([["its names were resolved", "SELECT * FROM roads"], ["it moved by itself", "SELECT *, random() AS r FROM roads"]])("have one drawing between them of a map whose query was changed while %s", async (_, sql) => {
    run("UPDATE layers SET sql = ? WHERE id = ?", sql, layer.id);
    const drawing = hold(), readers = many(20, lane), random = sql.includes("random");
    await drawing.waiting(20);
    if (random) await drawing.read(1);
    // The names are there, and most readers have not had their turn.
    else while (sharedDrawingsForTests().some(([name]) => name.startsWith("names"))) await new Promise((resolve) => setImmediate(resolve));
    run("UPDATE layers SET sql = 'SELECT * FROM roads WHERE size > 0' WHERE id = ?", layer.id);
    if (!random) await drawing.waiting(20);
    drawing.go();
    for (const answer of await Promise.all(readers)) {
      expect(answer).toMatchObject({ status: 200, tag: expect.any(String) });
      expect(answer.text).toContain(whole);
    }
    // One for the state before, and one for this; a late turn may bring another.
    expect(drawing.begun()).toBeLessThan(5);
  });

  it("are each refused once the owner has taken the map back, whoever came first", async () => {
    const drawing = hold(), readers = many(20, lane);
    await drawing.waiting(20);
    await drawing.read(1);
    unpublishMap(ada, map.id, revision());
    const after = ask(undefined, lane);
    expect(await after).toMatchObject(gone);
    drawing.go();
    for (const answer of await Promise.all(readers)) {
      expect(answer).toMatchObject(gone);
      expect(answer.text).not.toContain(whole);
    }
    expect(await ask(undefined, lane)).toMatchObject(gone);
    expect(drawing.begun()).toBe(1);
  });

  it("are refused from the moment the map is taken back, also when some have their answer already", async () => {
    const drawing = hold(), answered: Answer[] = [];
    let taken = 0;
    const readers = many(20, lane).map((reader) => reader.then((answer) => {
      answered.push(answer);
      if (answered.length === 5) { unpublishMap(ada, map.id, revision()); taken = answered.length; }
    }));
    await drawing.waiting(20);
    await drawing.read(1);
    drawing.go();
    await Promise.all(readers);
    expect(taken).toBe(5);
    expect(answered.slice(0, 5).every((answer) => answer.status === 200)).toBe(true);
    // One more may have been judged before the map was taken back.
    expect(answered.slice(6).map((answer) => answer.status)).toEqual(answered.slice(6).map(() => 404));
  });

  it("wait on when one of them leaves, and end the drawing when all have", async () => {
    const drawing = hold(), leaving = [new AbortController(), new AbortController(), new AbortController()];
    const readers = leaving.map(({ signal }) => ask(signal, lane));
    await drawing.waiting(3);
    await drawing.read(1);
    leaving[0].abort();
    expect((await readers[0]).status).toBe(499);
    expect(drawing.signals[0]!.aborted).toBe(false);
    leaving[1].abort(); leaving[2].abort();
    expect((await Promise.all(readers.slice(1))).map(({ status }) => status)).toEqual([499, 499]);
    expect(drawing.signals[0]!.aborted).toBe(true);
    expect(sharedDrawingsForTests()).toEqual([]);
    // Who comes now has a drawing of their own.
    drawing.go();
    expect(await ask(undefined, lane)).toMatchObject({ status: 200 });
    expect(drawing.begun()).toBe(2);
  });

  it("get the answer though the one who came first has left", async () => {
    const drawing = hold(), first = new AbortController(), left = ask(first.signal, lane);
    await drawing.waiting(1);
    const others = many(3, lane);
    await drawing.waiting(4);
    await drawing.read(1);
    first.abort();
    expect((await left).status).toBe(499);
    drawing.go();
    for (const answer of await Promise.all(others)) {
      expect(answer).toMatchObject({ status: 200, caching: "private, no-cache" });
      expect(answer.text).toContain(whole);
    }
    expect(drawing.begun()).toBe(1);
  });
});

describe("a reader who comes after a change", () => {
  it.each<[string, () => unknown, (answer: Answer, before: Answer) => void]>([
    ["of a layer's query", () => edit({ sql: "SELECT * FROM roads WHERE size > 1" }), (answer) => { expect(answer.text).not.toContain("roads a"); }],
    ["of the fields shown", () => edit({ publishedFields: ["size"] }), (answer) => { expect(answer.text).not.toContain("roads a"); }],
    ["of a layer hidden", () => edit({ visible: false }), (answer) => { expect(answer.text).not.toContain("roads a"); }],
    ["of who may frame the map", () => writeStoredSettings({ "publishing.embedding": "off" }, metadataDb()), (answer, before) => { expect(answer.tag).not.toBe(before.tag); }],
    ["of the data", () => {
      const file = "tables/roads-again.parquet";
      copyFileSync(path.join(directory, tables.parks.file), path.join(directory, file));
      run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables.roads.id);
    }, (answer) => { expect(answer.text).toContain("parks a"); expect(answer.text).not.toContain("roads a"); }],
  ])("%s has it drawn anew, though a drawing from before is under way", async (_, change, judge) => {
    const before = await ask();
    invalidatePublishedToken(token);
    const drawing = hold(), early = ask();
    await drawing.waiting(1);
    await drawing.read(1);
    await change();
    const late = ask();
    // A map without a layer to show is drawn at once.
    await Promise.race([late, vi.waitFor(() => { expect(sharedDrawingsForTests()).toHaveLength(2); }, 10_000)]);
    drawing.go();
    const answer = await late;
    expect(answer).toMatchObject({ status: 200, caching: "private, no-cache" });
    judge(answer, before);
    await early;
  });

  it.each<[string, () => unknown, string]>([
    ["of a layer's query", () => edit({ sql: "SELECT * FROM roads WHERE size > 1" }), '"value":1'],
    ["of a card", () => run("UPDATE maps SET widgets = replace(widgets, '\"field\":null,\"agg\":\"count\"', '\"field\":\"size\",\"agg\":\"sum\"') WHERE id = ?", map.id), '"value":3'],
  ])("%s has the numbers counted anew, though a count from before is under way", async (_, change, after) => {
    await ask(undefined, "the numbers");
    const drawing = hold(), early = ask(undefined, "the numbers");
    await drawing.waiting(1);
    await drawing.read(1);
    await change();
    const late = ask(undefined, "the numbers");
    await vi.waitFor(() => { expect(sharedDrawingsForTests()).toHaveLength(2); }, 10_000);
    drawing.go();
    expect((await late).text).toContain(after);
    await early;
  });

  it("is refused where the map is deleted or public access paused", async () => {
    const drawing = hold(), early = ask();
    await drawing.waiting(1);
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "1");
    expect(await ask()).toMatchObject({ status: 503, caching: "private, no-store" });
    vi.stubEnv("DEZFIL_PAUSE_PUBLIC_ACCESS", "");
    await removeMap(ada, map.id, revision());
    expect(await ask()).toMatchObject(gone);
    drawing.go();
    expect(await early).toMatchObject(gone);
  });

  it("and is charged for the request while others wait for the same drawing", async () => {
    vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "3");
    const drawing = hold(), readers = many(3);
    await drawing.waiting(3);
    expect(await ask()).toMatchObject({ status: 429, caching: "private, no-store" });
    drawing.go();
    expect((await Promise.all(readers)).map(({ status }) => status)).toEqual([200, 200, 200]);
  });

  it("of the data is held for the next, not what an earlier drawing still brings", async () => {
    const drawing = hold(), early = many(5);
    await drawing.waiting(5);
    await drawing.read(1);
    const file = "tables/roads-again.parquet";
    copyFileSync(path.join(directory, tables.parks.file), path.join(directory, file));
    run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables.roads.id);
    drawing.go();
    // They asked before the change, and get what they asked for, not to be kept.
    for (const answer of await Promise.all(early)) expect(answer).toMatchObject({ status: 200, tag: null, caching: "private, no-store" });
    const next = await ask();
    expect(next).toMatchObject({ status: 200, caching: "private, no-cache" });
    expect(next.text).toContain("parks a");
  });

  it("that was undone meanwhile is not answered with what was read under it", async () => {
    // Another dataset has the name while the first drawing reads, and gives it back.
    const name = (id: string, as: string) => run("UPDATE data_tables SET name = ? WHERE id = ?", as, id);
    const drawing = hold(), render = vi.mocked(layers.renderLayer).getMockImplementation()!;
    let first = true;
    vi.mocked(layers.renderLayer).mockImplementation((...args) => {
      if (first) { first = false; name(tables.roads.id, "streets"); name(tables.parks.id, "roads"); }
      return render(...args);
    });
    const early = ask();
    await drawing.read(1);
    name(tables.parks.id, "parks"); name(tables.roads.id, "roads");
    const late = many(3);
    await drawing.waiting(4);
    drawing.go();
    for (const answer of await Promise.all(late)) {
      expect(answer).toMatchObject({ status: 200, caching: "private, no-cache" });
      expect(answer.text).toContain("roads a");
      expect(answer.text).not.toContain("parks a");
    }
    expect((await early).tag).toBeNull();
    // The three had one more between them, and nobody holds the first.
    expect(drawing.begun()).toBe(2);
    expect((await ask()).text).toContain("roads a");
  });
});

describe("who waits while the deletion of the owner's account is accepted", () => {
  it.each<[string, () => unknown, object]>([
    ["is still answered", () => {}, { status: 200, tag: null, caching: "private, no-store" }],
    ["is refused where the map was taken back before", () => unpublishMap(ada, map.id, revision()), gone],
    ["is refused where a layer was hidden before", () => edit({ visible: false }), gone],
  ])("%s", async (_, before, status) => {
    const drawing = hold(), readers = many(3);
    await drawing.waiting(3);
    await drawing.read(1);
    await before();
    run("UPDATE accounts SET status = 'deleting' WHERE id = ?", ada.accountId);
    expect(await ask()).toMatchObject(gone);
    drawing.go();
    for (const answer of await Promise.all(readers)) expect(answer).toMatchObject(status);
    expect(await ask()).toMatchObject(gone);
  });

  it.each(Object.keys(lanes))("is answered %s where the map was handed to somebody else before", async (lane) => {
    const eve = testAccountScope(undefined, "eve");
    await ask(undefined, lane);
    invalidatePublishedToken(token);
    const drawing = hold(), readers = many(3, lane);
    await drawing.waiting(3);
    await drawing.read(1);
    metadataDb().transaction(() => throughTransferGate({ kind: "map", id: map.id, from: ada.accountId, to: eve.accountId }, metadataDb(),
      () => run("UPDATE maps SET owner_id = ? WHERE id = ?", eve.accountId, map.id))).immediate();
    run("UPDATE accounts SET status = 'deleting' WHERE id = ?", ada.accountId);
    drawing.go();
    // Eve has no dataset of that name, and the map says so.
    for (const answer of [...await Promise.all(readers), await ask(undefined, lane)]) {
      expect(answer).toMatchObject({ status: 200, tag: null });
      expect(answer.text).not.toContain(lanes[lane].whole);
    }
  });
});

describe("who waits for the numbers while the owner changes the map", () => {
  it.each<[string, () => unknown, object, string]>([
    ["shows no cards any more", () => run("UPDATE maps SET widgets_published = 0 WHERE id = ?", map.id), gone, "not_found"],
    ["takes the card away", () => run("UPDATE maps SET widgets = '[]' WHERE id = ?", map.id), { status: 200 }, '"widgets":[]'],
    ["narrows the layer's query", () => run("UPDATE layers SET sql = 'SELECT * FROM roads WHERE size > 1' WHERE id = ?", layer.id), { status: 200, caching: "private, no-cache" }, '"value":1'],
    ["deletes the dataset", () => run("DELETE FROM data_tables WHERE id = ?", tables.roads.id), { status: 200, tag: null }, '"errorCode"'],
  ])("is answered from the map as it is by then: the owner %s", async (_, change, status, text) => {
    await ask(undefined, "the numbers");
    const drawing = hold(), readers = many(5, "the numbers");
    await drawing.waiting(5);
    await drawing.read(1);
    change();
    drawing.go();
    for (const answer of await Promise.all(readers)) {
      expect(answer).toMatchObject(status);
      expect(answer.text).toContain(text);
      expect(answer.text).not.toContain('"value":2');
    }
  });
});

it("who has waited past the freshness bound is not answered from a view held longer", async () => {
  await ask();
  invalidatePublishedToken(token);
  let clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  // The first drawing is held open alone; those after it go through.
  const gate = Promise.withResolvers<void>(), render = layers.renderLayer;
  gates.push(gate);
  let begun = 0;
  vi.spyOn(layers, "renderLayer").mockImplementation(async (...args) => {
    const first = begun++ === 0, answer = await render(...args);
    if (first) await gate.promise;
    return answer;
  });
  const waits = ask();
  await vi.waitFor(() => { expect(begun).toBe(1); });
  clock += 1000;
  run("UPDATE maps SET name = 'Survey 2' WHERE id = ?", map.id);
  // This view is held, and one second later its data is replaced.
  expect((await ask()).text).toContain("roads a");
  clock += 1000;
  const file = "tables/roads-again.parquet";
  copyFileSync(path.join(directory, tables.parks.file), path.join(directory, file));
  run("UPDATE data_tables SET file = ? WHERE id = ?", file, tables.roads.id);
  clock += 38_000;
  gate.resolve();
  const answer = await waits;
  expect(answer).toMatchObject({ status: 200, caching: "private, no-cache" });
  expect(answer.text).toContain("Survey 2");
  expect(answer.text).toContain("parks a");
});

it("a setting changed and changed back by an administrator while the map is drawn is in nobody's answer", async () => {
  vi.stubEnv("DEZFIL_SATELLITE_URL", "https://tiles.example.test/{z}/{x}/{y}.jpg");
  const credit = (text: string) => writeStoredSettings({ satelliteAttribution: text }, metadataDb());
  credit("Right Credit");
  run("UPDATE maps SET basemap = 'satellite' WHERE id = ?", map.id);
  await ask();
  invalidatePublishedToken(token);
  let answered = 0;
  const drawing = hold(), readers = many(20).map((reader) => reader.then((answer) => { if (++answered === 3) credit("Right Credit"); return answer; }));
  await drawing.waiting(20);
  await drawing.read(1);
  credit("Wrong Credit");
  drawing.go();
  const answers = await Promise.all(readers);
  for (const { text } of [...answers, await ask()]) { expect(text).toContain("Right Credit"); expect(text).not.toContain("Wrong Credit"); }
  // The first were answered while the setting was another.
  expect(answers.filter(({ tag }) => tag === null).length).toBeLessThan(20);
  expect(drawing.begun()).toBe(1);
});

describe("a drawing that fails", () => {
  // Before it the same readers wait together for the map's names, which is not
  // the drawing: a gate opened then lets each of them come to one of their own.
  const inOneDrawing = (readers: number) => vi.waitFor(() => { expect(sharedDrawingsForTests()).toEqual([[expect.not.stringMatching(/^names /), readers]]); }, { timeout: 10_000, interval: 5 });

  it("fails those who waited for it, and nobody after them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const gate = Promise.withResolvers<void>();
    const render = vi.spyOn(layers, "renderLayer").mockImplementation(async () => { await gate.promise; throw new Error("The disk is gone."); });
    const readers = many(5);
    await inOneDrawing(5);
    gate.resolve();
    expect((await Promise.all(readers)).map(({ status }) => status)).toEqual([500, 500, 500, 500, 500]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(sharedDrawingsForTests()).toEqual([]);
    render.mockRestore();
    expect(await ask()).toMatchObject({ status: 200, caching: "private, no-cache" });
  });

  it("in one layer reaches those who waited, and is never kept by them", async () => {
    await edit({ sql: "SELECT *, 1 AS gone FROM roads" });
    run("UPDATE layers SET sql = 'SELECT nothing FROM roads' WHERE id = ?", layer.id);
    const drawing = hold(), readers = many(5);
    await inOneDrawing(5);
    drawing.go();
    for (const answer of await Promise.all(readers)) {
      expect(answer).toMatchObject({ status: 200, tag: null, caching: "private, no-store" });
      expect(answer.text).toContain('"ok":false');
    }
    expect(drawing.begun()).toBe(1);
  });
});

describe("a map whose query answers otherwise by itself", () => {
  const drawn = async (now: number) => JSON.stringify((await getPublishedView(token, now))!.layers[0].render.geojson);

  it("is drawn for each reader, but where the view held for its freshness bound answers them", async () => {
    await edit({ sql: "SELECT *, random() AS r FROM roads" });
    const start = Date.now(), drawing = hold();
    const readers = [drawn(start)];
    await drawing.read(1);
    // One comes past the bound of the view that the first will leave.
    readers.push(drawn(start + 1000), drawn(start + 60_000));
    await drawing.waiting(3);
    drawing.go();
    const [first, within, past] = await Promise.all(readers);
    expect(within).toBe(first);
    expect(past).not.toBe(first);
    expect(drawing.begun()).toBe(2);
  });

  it("has its numbers counted again for readers who came once a count had begun", async () => {
    await edit({ sql: "SELECT * FROM roads WHERE random() < 2" });
    const drawing = hold(), readers = many(1, "the numbers");
    await drawing.read(1);
    readers.push(...many(3, "the numbers"));
    await drawing.waiting(4);
    drawing.go();
    for (const answer of await Promise.all(readers)) expect(answer).toMatchObject({ status: 200, tag: null, caching: "private, no-store" });
    // For the first, and once more for the three who came meanwhile.
    expect(drawing.begun()).toBe(2);
  });
});

it("a large map is sent to all from one text", async () => {
  const from = vi.spyOn(Buffer, "from"), drawing = hold(), readers = Array.from({ length: 10 }, () => GET(
    socketRequest(new Request(`http://instance.test/api/published/${token}`)), { params: Promise.resolve({ token }) }));
  await drawing.waiting(10);
  drawing.go();
  const chunks = await Promise.all((await Promise.all(readers)).map(async (response) => (await response.body!.getReader().read()).value!));
  expect(new Set(chunks).size).toBe(1);
  expect(JSON.parse(new TextDecoder().decode(chunks[0]))).toMatchObject({ name: "Survey" });
  expect(from.mock.calls.filter(([text]) => typeof text === "string" && text.includes("roads a"))).toHaveLength(1);
});
