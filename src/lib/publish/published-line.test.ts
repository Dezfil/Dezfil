import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/published/[token]/route";
import { GET as readNumbers } from "@/app/api/published/[token]/widget-values/route";
import { EvaluationCancelled } from "@/lib/api/errors";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import * as layers from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { Layer } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import * as bounded from "@/lib/query/bounded";
import { forgetPublications } from "@/lib/query/publication-namespace";
import { testAccountScope } from "@/lib/test-support/accounts";
import * as widgetService from "@/lib/widget-service";
import { createLine, drawingLine, drawingsAtOnce, type Place } from "./drawing-line";
import { invalidatePublishedToken } from "./publication-resolution";
import { getPublishedView, publishMap, resetPublishCache, unpublishMap } from "./publish-service";
import { resetRateLimits } from "./rate-limit";
import { sharedDrawingsForTests } from "./shared-drawing";

/**
 * Many different published maps opened in one moment: a few are drawn at once
 * and the others wait their turn. Here there is room for two and one place is
 * taken all the time, so that everything that waits waits for certain. Each
 * drawing stays open until the case lets it go.
 *
 * Ada's maps each draw her `roads` and count them on a card.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
interface Published { id: string; layer: Layer; token: string }
let directory: string, taken: Place, ada: AccountScope, first: Published, second: Published, third: Published;

const revision = (id: string) => ({ expectedRevision: readDocumentRevision({ kind: "map", id })?.editRevision });
const run = (sql: string, ...values: unknown[]) => { expect(metadataDb().prepare(sql).run(...values).changes).toBe(1); };
async function upload(name: string): Promise<void> {
  const file = path.join(directory, `${name}.csv`);
  await writeFile(file, `kind,size,lon,lat\n${name} a,1,1,2\n${name} b,2,3,4\n`);
  await ingestFile(ada, file, `${name}.csv`);
}
async function publish(name: string): Promise<Published> {
  const { id } = createMap(ada, name), layer = await layers.createLayer(ada, id, { name, sql: "SELECT * FROM roads" }, revision(id));
  run("UPDATE maps SET widgets = ? WHERE id = ?", JSON.stringify([{ id: "w", type: "formula", layerId: layer.id, title: "W", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }]), id);
  return { id, layer, token: publishMap(ada, id, {}, revision(id)).token };
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "published-line-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "1000");
  // One layer may take all of the memory that the queries share.
  vi.stubEnv("DEZFIL_RENDER_CAP_BYTES", "2000000000");
  taken = drawingLine().stand("another map");
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits();
  ada = testAccountScope(undefined, "ada");
  await upload("roads");
  [first, second, third] = [await publish("First"), await publish("Second"), await publish("Third")];
  // Their names are known, as for any map that was read since the server began.
  for (const { token } of [first, second, third]) { await getPublishedView(token, Date.now()); invalidatePublishedToken(token); }
  drawings.length = 0; hold();
});
afterEach(async () => {
  vi.useRealTimers();
  taken.leave();
  // A case that failed leaves nothing open for the next one.
  await vi.waitFor(() => { drawings.forEach((drawing) => drawing.go()); expect([sharedDrawingsForTests(), drawingLine().state()]).toEqual([[], { drawing: 0, waiting: 0 }]); });
  vi.restoreAllMocks();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

/** The drawings that were begun, in their order; each stays open until told. */
const drawings: { layer: string; signal?: AbortSignal; go(): void }[] = [];
function hold() {
  const open = async <T>(layer: string, signal: AbortSignal | undefined, draw: () => Promise<T>): Promise<T> => {
    const gate = Promise.withResolvers<void>();
    drawings.push({ layer, signal, go: gate.resolve });
    try { return await draw(); } finally { await Promise.race([gate.promise, new Promise((resolve) => signal?.addEventListener("abort", resolve))]); }
  };
  const render = layers.renderLayer, count = widgetService.computeWidgetValues;
  vi.spyOn(layers, "renderLayer").mockImplementation((scope, layer, signal, opts) =>
    opts?.published ? open(layer.name, signal, () => render(scope, layer, signal, opts)) : render(scope, layer, signal, opts));
  vi.spyOn(widgetService, "computeWidgetValues").mockImplementation((...args) => open(args[2][0].name, args[5], () => count(...args)));
}
/** The clock is in its query. */
const moving = ({ layer }: Published) => run("UPDATE layers SET sql = 'SELECT *, now() AS seen FROM roads' WHERE id = ?", layer.id);
const begun = () => drawings.map(({ layer }) => layer);
const nth = async (n: number) => { await vi.waitFor(() => { expect(drawings.length).toBeGreaterThanOrEqual(n); }, { timeout: 10_000, interval: 5 }); return drawings[n - 1]; };
const inLine = (waiting: number) => vi.waitFor(() => { expect(drawingLine().state()).toEqual({ drawing: 2, waiting }); }, { timeout: 10_000, interval: 5 });
/** Goes on once it is so, also where the timers stand still. */
const until = async (so: () => boolean) => { while (!so()) await new Promise((resolve) => setImmediate(resolve)); };
const readersOf = (n: number) => vi.waitFor(() => { expect(sharedDrawingsForTests().reduce((sum, [, readers]) => sum + readers, 0)).toBe(n); }, { timeout: 10_000, interval: 5 });

interface Answer { status: number; tag: string | null; caching: string | null; again: string | null; text: string }
type Route = (request: Request, context: { params: Promise<{ token: string }> }) => Promise<Response>;
const lanes: Record<string, { route: Route; address: string; whole: string; fewer: string }> = {
  "the view": { route: GET, address: "", whole: "roads a", fewer: "roads b" },
  "the numbers": { route: readNumbers, address: "/widget-values", whole: '"value":2', fewer: '"value":1' },
};

it("as many are drawn at once as could each have a layer of the largest answer, two at the least, and no more than the engine runs at once", () => {
  const atOnce = (memoryMb: number, largest: number) => { vi.stubEnv("DEZFIL_QUERY_MEMORY_MB", String(memoryMb)); vi.stubEnv("DEZFIL_RENDER_CAP_BYTES", String(largest)); return drawingsAtOnce(); };
  expect([atOnce(2048, 134_217_728), atOnce(4096, 134_217_728), atOnce(768, 134_217_728), atOnce(64, 134_217_728), atOnce(768, 60_000_000)]).toEqual([3, 4, 2, 2, 3]);
});

it.each([12, 19, 25])("the numbers of a map that moves by itself reach all who ask, also where one count takes %i seconds, and none older than their question", async (seconds) => {
  taken.leave();
  moving(second);
  const named = getPublishedView(second.token, Date.now()); (await nth(1)).go(); await named;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const counts: number[] = [];
  vi.mocked(widgetService.computeWidgetValues).mockImplementation(async () => {
    const value = performance.now();
    counts.push(value);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    return { widgets: [{ id: "w", type: "formula", value, baseline: value }], layers: [] };
  });
  const read = async () => {
    const asked = performance.now(), response = await readNumbers(socketRequest(new Request(`http://instance.test/api/published/${second.token}/widget-values`)), { params: Promise.resolve({ token: second.token }) });
    const { widgets } = await response.json() as { widgets?: { value: number }[] };
    return { status: response.status, tag: response.headers.get("etag"), newer: !!widgets && widgets[0].value >= asked, waited: (performance.now() - asked) / 1000 };
  };
  // Twenty pages in the first moment, and then five more in each count that follows.
  const readers: ReturnType<typeof read>[] = [];
  let over = false;
  for (let step = 0; !over; step++) {
    const at = step / 4, wave = Math.floor(at / seconds);
    if (at < 5) readers.push(read());
    else if (wave < 5 && at % seconds >= 3 && at % seconds < 4.25) readers.push(read());
    if (wave === 5 && at % seconds === 0) void Promise.all(readers).then(() => { over = true; });
    for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(250);
    expect(step).toBeLessThan(2000);
  }
  const answers = await Promise.all(readers);
  expect(answers.filter(({ status, tag, newer }) => status !== 200 || tag !== null || !newer)).toEqual([]);
  // The count they came in, and the next: nobody waits for a third.
  expect(Math.max(...answers.map(({ waited }) => waited))).toBeLessThanOrEqual(2 * seconds + 1);
  expect(counts).toHaveLength(6);
});

describe("a link that has a place", () => {
  const stands = (line: ReturnType<typeof createLine>, ...links: string[]) => links.map((link) => {
    const place = line.stand(link), one = { link, drawing: place.turn === null, leave: place.leave };
    void place.turn?.then(() => { one.drawing = true; }, () => {});
    return one;
  });
  const drawing = (places: { link: string; drawing: boolean }[]) => places.map((one) => one.drawing);
  const turns = () => new Promise((resolve) => setImmediate(resolve));

  it("never gets the last free one, which goes to the next of another link", async () => {
    const places = stands(createLine(() => 3), "a", "a", "a", "b", "c");
    expect(drawing(places)).toEqual([true, true, false, true, false]);
    // Another link's place that comes free is the last one again.
    places[3].leave(); await turns();
    expect(drawing(places)).toEqual([true, true, false, true, true]);
  });

  it("keeps its turn before who came later, once a place of its own is given back", async () => {
    const places = stands(createLine(() => 2), "a", "a", "b", "c");
    expect(drawing(places)).toEqual([true, false, true, false]);
    places[0].leave(); await turns();
    expect(drawing(places)).toEqual([true, true, true, false]);
  });

  it("does not keep the last one from a link that has none", async () => {
    const places = stands(createLine(() => 1), "a", "b");
    expect(drawing(places)).toEqual([true, false]);
    places[0].leave(); await turns();
    expect(drawing(places)).toEqual([true, true]);
  });
});

it.each([["the view", "the numbers"], ["the numbers", "the view"]])("a slow map that has %s drawn does not take the last place for %s", async (one, other) => {
  taken.leave();
  const askFor = async (lane: string, { token }: Published) => (await lanes[lane].route(socketRequest(new Request(`http://instance.test/api/published/${token}${lanes[lane].address}`)), { params: Promise.resolve({ token }) })).status;
  const slow = [askFor(one, first)]; await nth(1);
  slow.push(askFor(other, first)); await readersOf(2);
  const another = askFor(one, second);
  await vi.waitFor(() => { expect(begun()).toEqual(["First", "Second"]); });
  expect(drawingLine().state()).toEqual({ drawing: 2, waiting: 1 });
  drawings[1].go();
  expect(await another).toBe(200);
  // It has its turn when its own place is free again.
  drawings[0].go(); (await nth(3)).go();
  expect([await Promise.all(slow), begun()]).toEqual([[200, 200], ["First", "Second", "First"]]);
});

describe.each(Object.keys(lanes))("who asks for %s of a map that is not yet drawn", (lane) => {
  const { route, address, whole, fewer } = lanes[lane];
  async function ask({ token }: Published, { signal, holds }: { signal?: AbortSignal; holds?: string } = {}): Promise<Answer> {
    const request = socketRequest(new Request(`http://instance.test/api/published/${token}${address}`, { signal, headers: holds ? { "if-none-match": holds } : {} }));
    const response = await route(request, { params: Promise.resolve({ token }) }), header = (name: string) => response.headers.get(name);
    return { status: response.status, tag: header("etag"), caching: header("cache-control"), again: header("retry-after"), text: await response.text() };
  }
  const isWhole = (answer: Answer) => { expect(answer).toMatchObject({ status: 200, tag: expect.any(String) }); expect(answer.text).toContain(whole); };

  it("waits for those that came before, map by map", async () => {
    const answers = [ask(first), ask(second), ask(third)];
    await inLine(2);
    expect(begun()).toEqual(["First"]);
    (await nth(1)).go();
    isWhole(await answers[0]);
    (await nth(2)).go();
    isWhole(await answers[1]);
    (await nth(3)).go();
    isWhole(await answers[2]);
    expect(begun()).toEqual(["First", "Second", "Third"]);
  });

  it("shares one place in line with all who ask for that map, whatever they found it to be", async () => {
    const before = ask(first);
    await nth(1);
    const early = [ask(second), ask(second)];
    await readersOf(3);
    run("UPDATE layers SET sql = 'SELECT * FROM roads WHERE size > 1' WHERE id = ?", second.layer.id);
    const late = [ask(second), ask(second)];
    await readersOf(5);
    await inLine(1);
    drawings[0].go(); await before;
    (await nth(2)).go();
    // The map is drawn as it stands when its turn has come, once, for all four.
    const answers = await Promise.all([...early, ...late]);
    for (const answer of answers) {
      expect(answer).toMatchObject({ status: 200, tag: expect.any(String) });
      expect(answer.text).toContain(fewer); expect(answer.text).not.toContain(whole);
    }
    expect(new Set(answers.map(({ tag }) => tag)).size).toBe(1);
    expect(begun()).toEqual(["First", "Second"]);
    // And the tag is that of the state they were sent.
    drawings.length = 0; invalidatePublishedToken(second.token);
    const again = ask(second); (await nth(1)).go();
    expect((await again).tag).toBe(answers[0].tag);
  });

  it("shares the drawing with all who came before it began, also where the map moves by itself", async () => {
    moving(second);
    const before = ask(first);
    await nth(1);
    const each = [ask(second)];
    await inLine(1);
    // They ask when it stands in line already, and it has not begun by that.
    each.push(...Array.from({ length: 3 }, () => ask(second)));
    await readersOf(5);
    await inLine(1);
    drawings[0].go(); await before;
    (await nth(2)).go();
    for (const answer of await Promise.all(each)) expect(answer).toMatchObject({ status: 200, tag: null, caching: "private, no-store" });
    expect(begun()).toEqual(["First", "Second"]);
  });

  it("does not wait behind each reader of a map that moves by itself", async () => {
    moving(second);
    const crowd = [ask(second)];
    await nth(1);
    crowd.push(...Array.from({ length: 11 }, () => ask(second)));
    await vi.waitFor(() => { expect(sharedDrawingsForTests().map(([, readers]) => readers)).toEqual([12]); });
    drawings[0].go(); await Promise.race(crowd);
    for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve));
    const other = ask(third);
    const going = setInterval(() => { drawings.forEach((drawing) => drawing.go()); }, 5);
    isWhole(await other);
    for (const answer of await Promise.all(crowd)) expect(answer).toMatchObject({ status: 200, tag: null });
    clearInterval(going);
    // One view, which is held for all. One count for who came first, and one for
    // all who came while that was under way.
    expect(begun()).toEqual(lane === "the view" ? ["Second", "Third"] : ["Second", "Second", "Third"]);
  });

  it("gives up the place when the last who waited for that map has gone", async () => {
    const before = ask(first);
    await nth(1);
    const leaving = [new AbortController(), new AbortController()], left = leaving.map(({ signal }) => ask(second, { signal })), next = ask(third);
    await readersOf(4);
    leaving[0].abort();
    expect((await left[0]).status).toBe(499);
    await inLine(2);
    leaving[1].abort();
    expect((await left[1]).status).toBe(499);
    await inLine(1);
    drawings[0].go(); await before;
    (await nth(2)).go();
    isWhole(await next);
    expect(begun()).toEqual(["First", "Third"]);
  });

  it("waits until a drawing that nobody waits for any more has ended", async () => {
    const before = ask(third);
    await nth(1);
    const leaving = new AbortController(), left = ask(first, { signal: leaving.signal });
    await inLine(1);
    const stopping = Promise.withResolvers<void>(), slow = vi.fn(async (): Promise<never> => { await stopping.promise; throw new EvaluationCancelled(); });
    vi.mocked(layers.renderLayer).mockImplementationOnce(slow); vi.mocked(widgetService.computeWidgetValues).mockImplementationOnce(slow);
    drawings[0].go(); await before;
    await vi.waitFor(() => { expect(slow).toHaveBeenCalled(); });
    const next = ask(second);
    await inLine(1);
    leaving.abort();
    expect((await left).status).toBe(499);
    expect(drawingLine().state()).toEqual({ drawing: 2, waiting: 1 });
    stopping.resolve();
    (await nth(2)).go();
    isWhole(await next);
  });

  it("is told to come back when their turn has not come in twenty seconds, and who came later waits on", async () => {
    const before = ask(first);
    await nth(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const early = ask(second); await vi.waitFor(() => { expect(vi.getTimerCount()).toBeGreaterThan(0); });
    await vi.advanceTimersByTimeAsync(19_000);
    const late = ask(second);
    let told = false; void early.then(() => { told = true; });
    while (sharedDrawingsForTests().reduce((sum, [, readers]) => sum + readers, 0) < 3) await new Promise((resolve) => setImmediate(resolve));
    expect(told).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    const answer = await early;
    expect(answer).toMatchObject({ status: 503, again: "5", tag: null, caching: "private, no-store" });
    expect(JSON.parse(answer.text).error).toMatchObject({ code: "published_maps_busy" });
    vi.useRealTimers();
    await inLine(1);
    drawings[0].go(); await before;
    (await nth(2)).go();
    isWhole(await late);
  });

  it("is told so after twenty seconds in all, also where the map was changed while it was drawn for them", async () => {
    const before = ask(first);
    await nth(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const answer = ask(second); let told = false; void answer.then(() => { told = true; });
    await until(() => drawingLine().state().waiting === 1);
    await vi.advanceTimersByTimeAsync(15_000);
    drawings[0].go(); await until(() => drawings.length === 2);
    const next = ask(third); await until(() => drawingLine().state().waiting === 1);
    run("UPDATE layers SET sql = 'SELECT * FROM roads WHERE size > 1' WHERE id = ?", second.layer.id);
    drawings[1].go();
    // They stand in line again, behind the third map.
    await until(() => drawings.length === 3 && drawingLine().state().waiting === 1);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(told).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    expect(told).toBe(true);
    expect(await answer).toMatchObject({ status: 503, again: "5" });
    vi.useRealTimers();
    drawings[2].go();
    isWhole(await before); isWhole(await next);
    expect(begun()).toEqual(["First", "Second", "Third"]);
  });

  it("is told that what they hold stands where it does once it is their turn, and is not sent it again", async () => {
    const asked = ask(second); (await nth(1)).go();
    const { tag } = await asked;
    invalidatePublishedToken(second.token); drawings.length = 0;
    const before = ask(first);
    await nth(1);
    run("UPDATE layers SET sql = 'SELECT * FROM roads WHERE size > 1' WHERE id = ?", second.layer.id);
    const waiting = [ask(second, { holds: tag! }), ask(second)];
    await readersOf(3);
    run("UPDATE layers SET sql = 'SELECT * FROM roads' WHERE id = ?", second.layer.id);
    drawings[0].go(); await before;
    (await nth(2)).go();
    const [holder, other] = await Promise.all(waiting);
    expect(holder).toMatchObject({ status: 304, tag, text: "" });
    isWhole(other);
    expect(begun()).toEqual(["First", "Second"]);
  });

  it("is refused where the map was taken back meanwhile, and nothing is drawn for them", async () => {
    const before = ask(first);
    await nth(1);
    const waiting = [ask(second), ask(second)];
    await readersOf(3);
    unpublishMap(ada, second.id, revision(second.id));
    drawings[0].go(); await before;
    for (const answer of await Promise.all(waiting)) expect(answer).toMatchObject({ status: 404, caching: "private, no-store" });
    expect(begun()).toEqual(["First"]);
  });

  it.runIf(lane === "the numbers")("is refused them where the owner has taken the cards off meanwhile, and nothing is counted", async () => {
    const before = ask(first);
    await nth(1);
    const waiting = ask(second);
    await inLine(1);
    run("UPDATE maps SET widgets_published = 0 WHERE id = ?", second.id);
    drawings[0].go(); await before;
    expect(await waiting).toMatchObject({ status: 404, caching: "private, no-store" });
    expect(begun()).toEqual(["First"]);
  });

  // Such a state has no name to share a drawing under. Who comes before the
  // drawing begins needs none, since all that it reads is read after they came.
  it("shares the place also where the state of the map cannot be told", async () => {
    const before = ask(first);
    await nth(1);
    forgetPublications();
    vi.spyOn(bounded, "boundedEvaluation").mockRejectedValue(new Error("no names"));
    const each = [ask(second), ask(second), ask(second)];
    await readersOf(4);
    await inLine(1);
    vi.mocked(bounded.boundedEvaluation).mockRestore();
    drawings[0].go();
    (await nth(2)).go();
    for (const answer of await Promise.all(each)) isWhole(answer);
    await before;
    expect(begun()).toEqual(["First", "Second"]);
  });

  it.runIf(lane === "the view")("is answered from the view that was drawn while they stood in line, where it is as the map stands again", async () => {
    const early = ask(second);
    await nth(1);
    run("UPDATE layers SET sql = 'SELECT * FROM roads WHERE size > 1' WHERE id = ?", second.layer.id);
    const late = [ask(second), ask(second)];
    await readersOf(3);
    await inLine(1);
    run("UPDATE layers SET sql = 'SELECT * FROM roads' WHERE id = ?", second.layer.id);
    drawings[0].go();
    for (const answer of await Promise.all([early, ...late])) isWhole(answer);
    expect(begun()).toEqual(["Second"]);
  });

  it("does not stand in the way of the owner's own work", async () => {
    const reading = [ask(first), ask(second), ask(third)];
    await inLine(2);
    // What the builder draws, and taking a map back.
    expect(await layers.renderLayer(ada, second.layer)).toMatchObject({ ok: true });
    unpublishMap(ada, second.id, revision(second.id));
    expect(begun()).toEqual(["First"]);
    (await nth(1)).go(); (await nth(2)).go();
    expect((await Promise.all(reading)).map(({ status }) => status)).toEqual([200, 404, 200]);
  });

  it("and comes while the map is looked up at its turn, is answered from that drawing", async () => {
    const before = ask(first);
    await nth(1);
    const early = ask(second);
    await inLine(1);
    // Another dataset of the owner's: the names are resolved again, and that takes its time.
    await upload("parks");
    const gate = Promise.withResolvers<void>(), resolve = bounded.boundedEvaluation, asked = vi.fn();
    vi.spyOn(bounded, "boundedEvaluation").mockImplementation(async (work, options) => { asked(); await gate.promise; return resolve(work, options); });
    drawings[0].go();
    await vi.waitFor(() => { expect(asked).toHaveBeenCalled(); });
    const late = ask(second);
    for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
    gate.resolve();
    (await nth(2)).go();
    for (const answer of await Promise.all([early, late])) isWhole(answer);
    // The dataset changed what the first map's names are read from as well.
    (await nth(3)).go();
    isWhole(await before);
    expect(begun()).toEqual(["First", "Second", "First"]);
  });

  it.runIf(lane === "the numbers")("has a count of their own where the one under way could not tell its state", async () => {
    const before = ask(first);
    await nth(1);
    const early = ask(second);
    await inLine(1);
    // The names of the map's SQL are gone by its turn, and nothing answers for a while.
    forgetPublications();
    vi.spyOn(bounded, "boundedEvaluation").mockRejectedValue(new Error("no engine"));
    drawings[0].go(); await before;
    await nth(2);
    vi.mocked(bounded.boundedEvaluation).mockRestore();
    const late = ask(second);
    await inLine(1);
    drawings[1].go(); await early;
    (await nth(3)).go();
    isWhole(await late);
  });

  it("is not kept waiting by a drawing that failed", async () => {
    const fails = async () => { throw new Error("no"); };
    vi.mocked(layers.renderLayer).mockImplementationOnce(fails); vi.mocked(widgetService.computeWidgetValues).mockImplementationOnce(fails);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const answers = [ask(first), ask(second)];
    expect((await answers[0]).status).toBe(500);
    (await nth(1)).go();
    isWhole(await answers[1]);
  });
});
