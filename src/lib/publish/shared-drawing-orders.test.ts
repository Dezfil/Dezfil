import { copyFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/published/[token]/route";
import { GET as readNumbers } from "@/app/api/published/[token]/widget-values/route";
import { ApiError, EvaluationCancelled } from "@/lib/api/errors";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import * as layers from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import * as bindings from "@/lib/query/bindings";
import * as bounded from "@/lib/query/bounded";
import { openCollections } from "@/lib/query/evaluation-inputs";
import { readsUnderWay, trackInflight } from "@/lib/query/inflight";
import { publicationNamespace } from "@/lib/query/namespace";
import * as settledSql from "@/lib/query/settled-sql";
import { writeStoredSettings } from "@/lib/settings/store";
import { testAccountScope } from "@/lib/test-support/accounts";
import * as widgetService from "@/lib/widget-service";
import { publicationPendingForTests } from "./publication-resolution";
import { requirePublicationScope, resolvePublication, type PublicationScope } from "./publication-scope";
import { publicationTag } from "./publication-tag";
import { publishMap, resetPublishCache } from "./publish-service";
import { resetRateLimits } from "./rate-limit";
import { drawingLine, type Place } from "./drawing-line";
import { sharedDrawingsForTests } from "./shared-drawing";

/**
 * Readers and owner in a random order. Readers come to two published maps and
 * leave them, the owner changes and takes back what they can, the data is
 * replaced, an administrator changes a setting that the maps show, time
 * passes, and each query of a drawing goes on when it is its
 * turn in all that. Every answer is compared with the store as it stands in
 * the moment the answer begins, read here and not by the code under test.
 *
 * The routes and the store are the real ones. The engine has a stand-in: a
 * query waits, reads what its layer names by then, waits again, and answers
 * with what it read, or is refused or fails. So a seed runs the same each
 * time, and what is wrong is said with the seed and the step it was seen at.
 * The seeds were picked by faults planted in the code one at a time, such as a
 * link not judged again: each fault fails at least one of them. They run with
 * room for all drawings at once, and with room for one beside a place that is
 * taken all the time, where nearly every map waits for its turn while all this
 * goes on.
 */
const ORDERS = [[6, 4], [18, 4], [20, 4], [6, 1], [18, 1]], STEPS = 1500, HELD_MS = 30_000;
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, ada: AccountScope;
type Row = Record<string, string | number | null>;
const run = (sql: string, ...values: unknown[]) => metadataDb().prepare(sql).run(...values);
const one = (sql: string, ...values: unknown[]) => metadataDb().prepare(sql).get(...values) as Row | undefined;
const every = (sql: string, ...values: unknown[]) => metadataDb().prepare(sql).all(...values) as Row[];
const text = JSON.stringify;

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "drawing-orders-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); vi.stubEnv("DEZFIL_PUBLIC_RATE_LIMIT", "10000000");
  vi.stubEnv("DEZFIL_SATELLITE_URL", "https://tiles.example.test/{z}/{x}/{y}.jpg");
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits();
  ada = testAccountScope(undefined, "ada");
});
let taken: Place | null = null;
afterEach(async () => {
  taken?.leave(); taken = null;
  vi.restoreAllMocks(); vi.useRealTimers();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

function randomFrom(seed: number) {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

/** Two maps of a layer on `roads`, which a card counts, and one on `parks`.
 * No map names `rails`. */
async function twoMaps() {
  for (const name of ["roads", "parks", "rails"]) {
    const file = path.join(directory, `${name}.csv`);
    await writeFile(file, `kind,size,lon,lat\n${name} a,1,1,2\n`);
    await ingestFile(ada, file, `${name}.csv`);
  }
  const maps: { id: string; layer: string; tokens: string[] }[] = [];
  for (const name of ["One", "Two"]) {
    const { id } = createMap(ada, name), revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id })?.editRevision });
    const layer = await layers.createLayer(ada, id, { name: "L", sql: "SELECT * FROM roads" }, revision());
    await layers.createLayer(ada, id, { name: "K", sql: "SELECT * FROM parks" }, revision());
    run("UPDATE maps SET basemap = 'satellite', widgets = ? WHERE id = ?", text([{ id: "w", type: "formula", layerId: layer.id, title: "W", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }]), id);
    maps.push({ id, layer: layer.id, tokens: [publishMap(ada, id, {}, revision()).token] });
  }
  return maps;
}

const moves = (sql: string) => sql.includes("random()");
const nameIn = (sql: string) => /FROM (\w+)/.exec(sql)![1];
const dataOf = (sql: string) => one("SELECT id, file FROM data_tables WHERE name = ?", nameIn(sql));
/** What a link shows by the store as it stands: the map, and the SQL of what
 * is drawn or counted. Null where it shows nothing. */
function shown(token: string, numbers: boolean, owner = "active"): { map: unknown[]; sql: string[] } | null {
  const map = one("SELECT m.* FROM maps m JOIN accounts a ON a.id = m.owner_id WHERE m.publish_token = ? AND a.status = ?", token, owner);
  if (!map || (numbers && !map.widgets_published)) return null;
  const all = every("SELECT * FROM layers WHERE map_id = ? ORDER BY ordinal, id", map.id);
  if (!numbers) {
    const visible = all.filter((l) => l.visible);
    return { map: [map.name, ...visible.map((l) => [l.sql, l.published_fields])], sql: visible.map((l) => String(l.sql)) };
  }
  const [card] = JSON.parse(String(map.widgets)) as { title: string; layerId: string }[], sql = card && String(all.find((l) => l.id === card.layerId)!.sql);
  return card ? { map: [map.name, card.title, sql], sql: [sql] } : { map: [], sql: [] };
}

it.each(ORDERS)("whatever the order, each answer is true of the map in the moment it begins (seed %i, %i drawn at once)", async (seed, places) => {
  vi.stubEnv("DEZFIL_RENDER_CAP_BYTES", places === 1 ? "2000000000" : "1000000");
  if (places === 1) taken = drawingLine().stand("another map");
  const maps = await twoMaps(), random = randomFrom(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)], chance = (p: number) => random() < p;
  let step = 0, clock = 1_800_000_000_000;
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(clock);
  const wrong: string[] = [], seen = { whole: 0, short: 0, confirmed: 0, refused: 0, left: 0, failed: 0 };
  const say = (what: string, more?: unknown) => { wrong.push(`step ${step}: ${what} ${more === undefined ? "" : text(more)}`); };

  // The engine. A gate is a query that waits for its turn.
  const gates: (() => void)[] = [], running = new Set<string>(), drawing = new Map<AbortSignal, number>(), began = new WeakMap<AbortSignal, string>(), thrownAt = new Map<string, number>();
  const turn = (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    gates.push(resolve);
    const leave = () => { if (gates.includes(resolve)) gates.splice(gates.indexOf(resolve), 1); reject(new EvaluationCancelled()); };
    signal?.addEventListener("abort", leave, { once: true });
    if (signal?.aborted) leave();
  });
  async function query(what: string, scope: PublicationScope, sql: string, signal?: AbortSignal) {
    const inputs = openCollections()!, end = chance(0.25) ? "refused" as const : chance(0.06) ? "failed" as const : "read" as const;
    // Two of one layer for one state of the store were to be one. A drawing's
    // state is the one it began in, also where a query is asked once more.
    if (!began.has(signal!)) began.set(signal!, text([scope.token, every("SELECT * FROM maps"), every("SELECT * FROM layers"), every("SELECT * FROM data_tables"), credit]));
    const state = began.get(signal!)! + what;
    if (!moves(state) && running.has(state)) say("one state is drawn twice at the same time", [what, sql]);
    running.add(state);
    drawing.set(signal!, (drawing.get(signal!) ?? 0) + 1);
    if (drawing.size > places) say("more are drawn at once than there is room for", drawing.size);
    try {
      await turn(signal);
      requirePublicationScope(scope);
      const data = dataOf(sql);
      if (data) for (const { entries } of inputs) entries.set(String(data.id), { id: String(data.id), file: String(data.file) });
      await turn(signal);
      requirePublicationScope(scope);
      return { end: data ? end : "failed" as const, data };
    } finally {
      running.delete(state); drawing.set(signal!, drawing.get(signal!)! - 1);
      // Between two of its queries a drawing is not counted.
      if (drawing.get(signal!) === 0) drawing.delete(signal!);
    }
  }
  // It is asked for the names that a map's SQL binds, too, before the first drawing.
  vi.spyOn(bindings, "resolveSql").mockImplementation(async (_, sql, { datasets }) => ({ reads: [], datasets: datasets.filter(({ name }) => name === nameIn(sql)), geometry: new Set() }));
  vi.spyOn(bounded, "boundedEvaluation").mockImplementation(((_work: unknown, { scope, signal }: { scope: PublicationScope; signal: AbortSignal }) => trackInflight(turn(signal).then(() => publicationNamespace({} as never, scope)))) as never);
  vi.spyOn(settledSql, "settledLayers").mockImplementation(async (_, judged) => !judged.some(({ sql }) => moves(sql)));
  vi.spyOn(settledSql, "knownSettled").mockImplementation((judged) => !judged.some(({ sql }) => moves(sql)));
  vi.spyOn(layers, "renderLayer").mockImplementation((scope, layer, signal, opts) => trackInflight((async () => {
    const { end, data } = await query(layer.id, scope as PublicationScope, layer.sql, signal)
      .catch((error: unknown) => { if (error instanceof EvaluationCancelled) throw error; return { end: "failed" as const, data: undefined }; });
    if (end !== "read") return { layerId: layer.id, ok: false, error: { code: end === "refused" ? "query_memory_exceeded" : "sql_error", message: "No." } };
    await opts!.drawn!({} as never, "inline", []);
    const { published_fields: fields } = every("SELECT ? AS published_fields", layer.publishedFields && text(layer.publishedFields))[0];
    return { layerId: layer.id, ok: true, mode: "inline", geojson: { sql: [layer.sql, fields], data }, featureCount: 1, geometryType: "POINT", publishedFields: [] };
  })()) as never);
  vi.spyOn(widgetService, "computeWidgetValues").mockImplementation((scope, map, all, _selections, _only, signal, settled) => trackInflight((async () => {
    const [card] = map.widgets;
    if (!card) { settled!(true); return { widgets: [], layers: [] }; }
    const { sql } = all.find((l) => l.id === card.layerId)!, { end, data } = await query("numbers", scope as PublicationScope, sql, signal);
    if (end === "refused") throw new ApiError("query_memory_exceeded", "No.", 400);
    if (end === "failed") { const id = `failure ${thrownAt.size}`; thrownAt.set(id, step); throw new ApiError("sql_error", id, 400); }
    settled!(!moves(sql));
    return { widgets: [{ id: "w", type: "formula", value: text({ map: [map.name, card.title, sql], data }), baseline: 1 }], layers: [] };
  })()) as never);

  // The data as it was at each time, the credit of the maps' basemap with it,
  // and when a link last showed nothing.
  const past: { until: number; data: string[] }[] = [], absent = new Map<string, number>(), under = new Map<string, string>(), tags: string[] = [];
  let credit = "";
  const setCredit = (label: string) => { credit = label; writeStoredSettings({ satelliteAttribution: label }, metadataDb()); };
  setCredit("Credit 0");
  const dataNow = () => [...every("SELECT name, id, file FROM data_tables ORDER BY name").map(({ id, file }) => text([id, file])), credit];
  const waiting = new Set<AbortController>(), readers: Promise<void>[] = [];

  async function read(token: string, numbers: boolean, holds: string | null, stop: AbortController) {
    const came = step, cameAt = clock, name = `${token} ${numbers}`;
    waiting.add(stop);
    const request = new Request(`http://instance.test/api/published/${token}${numbers ? "/widget-values" : ""}`, { signal: stop.signal, headers: holds ? { "if-none-match": holds } : {} });
    const response = await (numbers ? readNumbers : GET)(socketRequest(request), { params: Promise.resolve({ token }) });
    // This is the moment. What it is compared with is read before anything else.
    waiting.delete(stop);
    const { status } = response, tag = response.headers.get("etag"), publication = resolvePublication(token), state = publication && publicationTag(publication);
    const current = numbers && state ? state.replace(/"$/, '.numbers"') : state, answered = clock, dataThen = dataNow(), ended = [...past];
    // An accepted deletion of the account lets a view finish for who came before.
    const ending = !numbers && absent.get(`accepted ${token}`)! > came ? shown(token, numbers, "deleting") : null, now = shown(token, numbers) ?? ending;
    const body = await response.text();
    const see = (what: keyof typeof seen) => { seen[what]++; };
    if (status === 499) { see("left"); if (!stop.signal.aborted) say("a reader who stayed is told that they left"); return; }
    if (status === 404) { see("refused"); if ((absent.get(name) ?? -1) < came) say("a map that was there all the time is not found"); return; }
    if (status === 304) { see("confirmed"); if (tag !== current || tag !== holds) say("a tag is confirmed that is not the map's", { tag, current, holds }); return; }
    if (status === 400) { see("failed"); const id = /failure \d+/.exec(body)?.[0]; if (id && thrownAt.get(id)! < came) say("a failure from before the reader came"); return; }
    if (!now) { say("a map is shown after it was taken away", { status, numbers }); return; }

    const parts: { ok: boolean; data?: Row }[] = [], credits: string[] = [];
    let map: unknown[];
    if (numbers) {
      const [card] = (JSON.parse(body) as { widgets: { value: string }[] }).widgets, value = card && JSON.parse(card.value) as { map: unknown[]; data: Row };
      map = value ? value.map : [];
      if (value) parts.push({ ok: true, data: value.data });
    } else {
      const view = JSON.parse(body) as { name: string; basemapAttribution: { label: string }[]; layers: { render: { ok: boolean; geojson: { sql: [string, string | null]; data: Row } } }[] };
      for (const { render } of view.layers) parts.push(render.ok ? { ok: true, data: render.geojson.data } : { ok: false });
      credits.push(view.basemapAttribution[0].label);
      map = [view.name, ...view.layers.map(({ render }, i) => render.ok ? render.geojson.sql : now.map[i + 1])];
    }
    const whole = parts.every((part) => part.ok), read = [...parts.filter((part) => part.ok).map(({ data }) => text([data!.id, data!.file])), ...credits];
    see(whole ? "whole" : "short");
    if (text(map) !== text(now.map)) say("the map as it was before a change", { map, now: now.map });
    if (tag && (!whole || now.sql.some(moves) || now === ending)) say("a tag on what is not to be kept");
    // Data has the freshness bound, and one who waited may have what was there as they came.
    const until = ended.findLast(({ data }) => read.every((part) => data.includes(part)))?.until ?? Infinity;
    const old = !read.every((part) => dataThen.includes(part));
    if (old && until < cameAt - HELD_MS) say("data that was replaced long before the reader came");
    if (old && tag && until < answered - HELD_MS) say("data from past the bound, under a tag");
    if (tag) {
      tags.push(tag);
      const known = under.get(tag), all = text([map, read]);
      if (known !== undefined && known !== all) say("one tag on two answers", { known, all });
      if (tag === current && old) say("the map's own tag on data from before");
      under.set(tag, all);
    }
  }

  // The owner. What a change undoes is done at some later step, or never.
  const undo: (() => void)[] = [];
  const setLayer = (column: string, value: unknown) => { const { layer } = pick(maps), was = one(`SELECT ${column} AS was FROM layers WHERE id = ?`, layer)!.was; run(`UPDATE layers SET ${column} = ? WHERE id = ?`, value, layer); undo.push(() => run(`UPDATE layers SET ${column} = ? WHERE id = ?`, was, layer)); };
  const newFile = (from: unknown) => { const file = `tables/again-${step}.parquet`; copyFileSync(path.join(directory, String(from)), path.join(directory, file)); return file; };
  let changed: string | null = null;
  const changeNames = (name: string) => {
    const other = one("SELECT id FROM data_tables WHERE name = 'rails'")!.id;
    run("UPDATE data_tables SET name = 'between' WHERE id = ?", other); run("UPDATE data_tables SET name = 'rails' WHERE name = ?", name); run("UPDATE data_tables SET name = ? WHERE id = ?", name, other);
    changed = changed ? null : name;
  };
  const changes: (() => void)[] = [
    () => setLayer("sql", pick(["SELECT * FROM roads", "SELECT * FROM roads WHERE size > 1", "SELECT * FROM parks", "SELECT *, random() FROM roads"])),
    () => setLayer("visible", 0),
    () => setLayer("published_fields", pick([null, '["kind"]', '["size"]'])),
    () => { run("UPDATE maps SET widgets_published = ? WHERE id = ?", chance(0.7) ? 1 : 0, pick(maps).id); },
    () => { run("UPDATE maps SET name = ? WHERE id = ?", `Name ${step}`, pick(maps).id); },
    () => { const data = pick(every("SELECT id, file FROM data_tables ORDER BY name")); if (data) run("UPDATE data_tables SET file = ? WHERE id = ?", newFile(data.file), data.id); },
    // An administrator's setting, which moves neither the map nor its data.
    () => { const was = credit; setCredit(`Credit ${step}`); undo.push(() => setCredit(was)); },
    // Another dataset has the name for a while.
    () => { if (changed) return; const name = pick(["roads", "parks"]); changeNames(name); undo.push(() => changeNames(name)); },
    // Taken back, and published again under the same link or another.
    () => { const map = pick(maps), token = map.tokens.at(-1)!, next = chance(0.5) ? token : `again-${step}`; run("UPDATE maps SET publish_token = NULL WHERE id = ?", map.id); undo.push(() => { run("UPDATE maps SET publish_token = ? WHERE id = ?", next, map.id); if (next !== token) map.tokens.push(next); }); },
    // An accepted deletion is final; here it is not, so that the run goes on.
    () => { for (const token of maps.flatMap(({ tokens }) => tokens)) absent.set(`accepted ${token}`, step); run("UPDATE accounts SET status = 'deleting' WHERE id = ?", ada.accountId); undo.push(() => run("UPDATE accounts SET status = 'active' WHERE id = ?", ada.accountId)); },
  ];

  for (; step < STEPS; step++) {
    const dice = random(), before = dataNow();
    if (dice < 0.3) for (let n = chance(0.2) ? 8 : 1; n > 0; n--) { const { tokens } = pick(maps); readers.push(read(chance(0.9) ? tokens.at(-1)! : pick(tokens), chance(0.4), chance(0.3) ? pick(tags.slice(-6)) ?? null : null, new AbortController())); }
    else if (dice < 0.68) gates.splice(Math.floor(random() * gates.length), 1)[0]?.();
    else if (dice < 0.71) pick([...waiting])?.abort();
    else if (dice < 0.79) { clock += pick([10, 1000, 5000, 31_000]); vi.setSystemTime(clock); }
    else if (dice < 0.89) pick(changes)();
    else undo.splice(chance(0.5) ? -1 : Math.floor(random() * undo.length), 1)[0]?.();
    if (text(before) !== text(dataNow())) past.push({ until: clock, data: before });
    for (const { tokens } of maps) for (const token of tokens) for (const numbers of [true, false]) if (!shown(token, numbers)) absent.set(`${token} ${numbers}`, step);
    for (let n = chance(0.7) ? 1 : 6; n > 0; n--) await new Promise((resolve) => setImmediate(resolve));
    if (gates.length > 0 && waiting.size === 0) say("a drawing goes on for nobody");
  }
  // Whoever is left has their answer once the engine goes on.
  let over = false;
  void Promise.all(readers).finally(() => { over = true; });
  await vi.waitFor(() => { for (const go of gates.splice(0)) go(); expect(over).toBe(true); }, { timeout: 20_000, interval: 1 });
  taken?.leave();
  expect(wrong).toEqual([]);
  expect([sharedDrawingsForTests(), drawingLine().state(), publicationPendingForTests(), readsUnderWay()]).toEqual([[], { drawing: 0, waiting: 0 }, 0, 0]);
  // The orders reach what they are here for.
  for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(0);
});
