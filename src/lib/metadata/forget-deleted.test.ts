import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { open } from "./db";
import { emptyLog, rewriteOnce, startEmptyingLog } from "./forget-deleted";
import { recordStep } from "./history";
import { deleteMap, insertMap, type MapRecord } from "./maps";
import { testAccountScope } from "@/lib/test-support/accounts";

const NAME = "Wells of the old quarter", NOTE = "Asked the neighbours about the well. ";
const map = (id: string, name: string, body: string | null): MapRecord => ({
  id, name, note: body === null ? null : { title: null, body, corner: "top-left" }, viewport: { lng: 0, lat: 20, zoom: 1.4 }, basemap: null, customBasemap: null, basemapLayers: null,
  legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: true, publishToken: null, publishedAt: null,
  published: false, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
});
let folder: string, file: string, db: Database.Database;
/** How often a text stands in the store's own file and in its log. */
const standing = (text: string) => [file, `${file}-wal`].map(at => existsSync(at) ? readFileSync(at).toString("latin1").split(text).length - 1 : 0);
/** One map whose note takes pages of its own, with a step in its history that holds the note again. */
function fill(store: Database.Database) {
  const note = NOTE.repeat(400);
  insertMap(testAccountScope(store), map("m1", NAME, note), store);
  recordStep({ mapId: "m1", scope: "map", targetId: "m1", op: "update", before: { note: "" }, after: { note }, at: 1 }, store);
}
/** The same store as a version wrote it that overwrote nothing. */
function older(work: (store: Database.Database) => void) {
  db.close();
  const store = new Database(file);
  store.pragma("foreign_keys = ON"); store.pragma("secure_delete = OFF"); store.pragma("application_id = 0");
  work(store); store.close();
}
beforeEach(() => { folder = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "forget-")); file = path.join(folder, "metadata.sqlite"); db = open(file); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); if (db.open) db.close(); rmSync(folder, { recursive: true, force: true }); });

it("leaves nothing of a deleted map in the store or in the log beside it", () => {
  fill(db);
  expect(emptyLog(db)).toBe(true);
  expect(standing(NAME)[0]).toBeGreaterThan(0); expect(standing(NOTE)[0]).toBeGreaterThan(700);
  insertMap(testAccountScope(db), map("m2", "Trees", null), db);
  deleteMap("m1", db);
  // Until the log is moved into it, the store's own file still has the map.
  expect(standing(NAME)[0]).toBeGreaterThan(0);
  expect(emptyLog(db)).toBe(true);
  expect(standing(NAME)).toEqual([0, 0]); expect(standing(NOTE)).toEqual([0, 0]);
  expect(standing("Trees")[0]).toBeGreaterThan(0);
});

it("leaves nothing of a name that was changed", () => {
  fill(db);
  db.prepare("UPDATE maps SET name = 'Wells' WHERE id = 'm1'").run();
  emptyLog(db);
  expect(standing(NAME)).toEqual([0, 0]);
});

it("does not wait for a reader and empties the log at the next pass", () => {
  fill(db); emptyLog(db); deleteMap("m1", db);
  const reader = new Database(file, { readonly: true });
  reader.exec("BEGIN"); reader.prepare("SELECT count(*) FROM maps").get();
  insertMap(testAccountScope(db), map("m2", "Trees", null), db);
  const began = performance.now();
  expect(emptyLog(db)).toBe(false);
  expect(performance.now() - began).toBeLessThan(1000);
  expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
  reader.close();
  expect(emptyLog(db)).toBe(true);
  expect(standing(NAME)).toEqual([0, 0]);
});

it("leaves the log alone inside a transaction and where nothing was written", () => {
  fill(db);
  db.transaction(() => { expect(emptyLog(db)).toBe(false); })();
  expect(emptyLog(db)).toBe(true);
  const asked = vi.spyOn(db, "pragma");
  expect(emptyLog(db)).toBe(true);
  expect(asked.mock.calls.flat()).not.toContain("wal_checkpoint(TRUNCATE)");
  // A write by another process counts as well.
  const other = new Database(file); other.exec("CREATE TABLE beside (word TEXT)"); other.close();
  expect(emptyLog(db)).toBe(true);
  expect(asked.mock.calls.flat()).toContain("wal_checkpoint(TRUNCATE)");
});

it("empties the log at a start, every minute and as the process ends, whatever became of a pass", () => {
  vi.useFakeTimers();
  const key = Symbol.for("dezfil.metadata-log"), host = process as unknown as Record<symbol, NodeJS.Timeout | undefined>;
  const before = host[key], others = process.listeners("exit"); host[key] = undefined;
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  let store: () => Database.Database | null = () => db;
  const gone = (id: string, work: () => void) => { insertMap(testAccountScope(db), map(id, NAME, null), db); deleteMap(id, db); work(); return standing(NAME); };
  try {
    fill(db); deleteMap("m1", db);
    expect(gone("m2", () => startEmptyingLog(() => store()))).toEqual([0, 0]);
    expect(gone("m3", () => vi.advanceTimersByTime(59_000))[1]).toBeGreaterThan(0);
    store = () => { throw new Error("no store"); }; vi.advanceTimersByTime(1000);
    expect(warned).toHaveBeenCalledOnce();
    store = () => null; vi.advanceTimersByTime(60_000);
    store = () => db; vi.advanceTimersByTime(60_000);
    expect(standing(NAME)).toEqual([0, 0]);
    // The one listener a second start leaves as well.
    startEmptyingLog(() => store());
    const ends = process.listeners("exit").filter(each => !others.includes(each));
    expect(ends).toHaveLength(1);
    expect(gone("m4", () => (ends[0] as () => void)())).toEqual([0, 0]);
  } finally {
    clearInterval(host[key]); host[key] = before;
    for (const each of process.listeners("exit")) if (!others.includes(each)) process.removeListener("exit", each);
  }
});

it("rewrites a store of an older version once, and a new one never", () => {
  expect(rewriteOnce(db)).toBe("clean");
  older(store => { fill(store); deleteMap("m1", store); });
  expect(standing(NOTE)[0], "an older version leaves the text").toBeGreaterThan(0);
  db = open(file); insertMap(testAccountScope(db), map("m2", "Trees", null), db);
  expect(rewriteOnce(db)).toBe("rewritten");
  expect(standing(NAME)).toEqual([0, 0]); expect(standing(NOTE)).toEqual([0, 0]);
  expect(db.prepare("SELECT name FROM maps").pluck().all()).toEqual(["Trees"]);
  expect(rewriteOnce(db)).toBe("clean");
  db.close(); db = open(file);
  expect(rewriteOnce(db)).toBe("clean");
});

it("starts without the rewrite where there is no room or another process is at the store", () => {
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  older(store => { fill(store); deleteMap("m1", store); });
  db = open(file);
  expect(rewriteOnce(db, () => 1000)).toBe("waits");
  expect(warned.mock.calls[0][0]).toMatch(/MB of free disk space/);
  const other = new Database(file); other.exec("BEGIN IMMEDIATE");
  expect(rewriteOnce(db)).toBe("waits");
  other.close();
  expect(standing(NOTE)[0]).toBeGreaterThan(0);
  expect(rewriteOnce(db)).toBe("rewritten");
  expect(standing(NOTE)).toEqual([0, 0]);
});
