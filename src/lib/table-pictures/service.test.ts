import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RenderDriver } from "@/lib/export/render-driver";
import * as engine from "@/lib/duckdb";
import { limits } from "@/lib/limits";
import { cardDefinition } from "@/lib/pictures/card";
import { renderMapImage, renderQueueState } from "@/lib/export/render-image";
import { metadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";
import { drawingLine } from "@/lib/publish/drawing-line";
import { removeTable } from "@/lib/table-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { tablePictureBrowser as browser, webpOf as webp } from "@/lib/test-support/table-pictures";
import { previewBasemaps } from "@/lib/basemap-offer";
import * as maps from "@/lib/pictures/start";
import * as passes from "./pass";
import * as sample from "./sample";
import { TablePictures, WANTED_MS } from "./service";
import { TABLE_PICTURE_WIDTHS, tablePictureHeight, tablePictureName, type TablePictureTheme } from "./shape";
import { TABLE_PICTURE_FOLDER } from "./store";

const OWNER = "test-account", ORIGIN = "http://fixture.test";
const geometry = { geometryColumn: "geom", geometryType: "POINT" };
const point = (at = 13) => stored(`SELECT ST_Point(${at}, 52) AS geom`, geometry);
let dir: string, now: number;
beforeEach(async () => { dir = await setupGeometryTest(); now = 1_000_000; });
afterEach(async () => { vi.restoreAllMocks(); delete process.env.DEZFIL_EXPORT_RENDER_CONCURRENCY; await cleanupGeometryTest(dir); });
const services: TablePictures[] = [];
afterEach(async () => { for (const service of services.splice(0)) { await service.drain(); service.clear(); service.tick(); } });
function serviceWith(driver: RenderDriver, options: { available?: () => boolean; mapsDue?: () => boolean } = {}) {
  const service = new TablePictures({ baseUrl: ORIGIN, now: () => now, available: () => true, mapsDue: () => false, driver, ...options });
  services.push(service);
  return service;
}
const ask = async (service: TablePictures, table: DataTable, theme: TablePictureTheme = "light") =>
  await service.kept(table, theme, TABLE_PICTURE_WIDTHS[0]) ? "picture" : service.want(table, OWNER, theme);
/** Asks until the answer is not that one is being made. */
async function settled(service: TablePictures, table: DataTable, theme: TablePictureTheme = "light") {
  for (;;) {
    const state = await ask(service, table, theme);
    if (state !== "making") return state;
    await service.drain();
  }
}
const files = () => { const at = path.join(process.env.DEZFIL_DATA_DIR!, TABLE_PICTURE_FOLDER); return existsSync(at) ? readdirSync(at) : []; };

it("makes the picture that is asked for, one for each theme, and keeps it", async () => {
  const { driver, drawn } = browser(), service = serviceWith(driver), table = await point();
  expect(await settled(service, table)).toBe("picture");
  expect(drawn).toEqual([{ table: table.id, theme: "light", shapes: 1, admitted: 200 }]);
  expect(files()).toHaveLength(2);
  expect(await settled(service, table, "dark")).toBe("picture");
  expect(await settled(service, table)).toBe("picture");
  expect(drawn).toHaveLength(2);
  for (const width of TABLE_PICTURE_WIDTHS) {
    expect(new Uint8Array((await service.kept(table, "dark", width))!)).toEqual(webp(width, tablePictureHeight(width)));
  }
  // Its pass is gone with it.
  expect(passes.tablePassesForTests()).toEqual([]);
});

it("no longer shows a picture that was made while the shapes were green, and makes a new one", async () => {
  const { driver, drawn } = browser(), service = serviceWith(driver), table = await point();
  // As the recipe before this one named it.
  const ground = createHash("sha256").update(JSON.stringify([3, previewBasemaps().light])).digest("hex").slice(0, 12);
  const at = path.join(process.env.DEZFIL_DATA_DIR!, TABLE_PICTURE_FOLDER);
  mkdirSync(at, { recursive: true });
  for (const width of TABLE_PICTURE_WIDTHS) writeFileSync(path.join(at, tablePictureName(table, "light", ground, width)), "green");
  expect(await ask(service, table)).toBe("making");
  expect(await settled(service, table)).toBe("picture");
  expect(drawn).toHaveLength(1);
  expect(new Uint8Array((await service.kept(table, "light", TABLE_PICTURE_WIDTHS[0]))!))
    .toEqual(webp(TABLE_PICTURE_WIDTHS[0], tablePictureHeight(TABLE_PICTURE_WIDTHS[0])));
});

it("runs nothing while nobody asks", async () => {
  const { driver, drawn } = browser(), service = serviceWith(driver), table = await point();
  expect(service.heldForTests()).toEqual({ wanted: [], setbacks: [], looking: false });
  await settled(service, table);
  service.tick();
  expect(service.heldForTests()).toEqual({ wanted: [], setbacks: [], looking: false });
  expect(drawn).toHaveLength(1);
});

it("makes one at a time, in the order they were asked, and none that nobody asks for any longer", async () => {
  const fake = browser(), service = serviceWith(fake.driver), tables = [await point(1), await point(2), await point(3), await point(4)];
  fake.hold();
  for (const table of tables) expect(await ask(service, table)).toBe("making");
  await vi.waitFor(() => expect(fake.drawn).toHaveLength(1));
  now += WANTED_MS - 1;
  await ask(service, tables[2]);
  now += 1;
  fake.release(); await service.drain();
  for (let i = 0; i < 4; i += 1) { service.tick(); await service.drain(); }
  expect(fake.drawn.map(({ table }) => table)).toEqual([tables[0].id, tables[2].id]);
  expect(fake.state.most).toBe(1);
});

it("begins no other until the engine has stopped for one that took too long", async () => {
  const { driver, drawn } = browser(), service = serviceWith(driver), slow = await point(1), quick = await point(2);
  const stopped = Promise.withResolvers<void>(), time = vi.spyOn(limits, "queryTimeoutMs", "get").mockReturnValue(20);
  const reads = vi.spyOn(engine, "withConnection").mockImplementationOnce(async () => { await stopped.promise; return undefined; });
  try {
    expect(await ask(service, slow)).toBe("making");
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 60));
    time.mockRestore();
    // Past any pause: only the engine that has not stopped holds it back.
    now += 60 * 60_000;
    expect(await ask(service, quick)).toBe("making");
    expect(service.busy).toBe(true);
    expect(reads).toHaveBeenCalledTimes(1);
  } finally { stopped.resolve(); }
  await service.drain();
  now += 60_000;
  expect(await settled(service, quick)).toBe("picture");
  expect(drawn.map(({ table }) => table)).toEqual([quick.id]);
});

it("has no picture, and says no more, where there is nothing to draw or nothing to draw it with", async () => {
  const fake = browser(), service = serviceWith(fake.driver);
  for (const table of [await stored("SELECT 1 AS id"), await stored("SELECT ST_Point(1, 2) AS geom WHERE false", geometry), await stored("SELECT ST_Point(390000, 5820000) AS geom", geometry)]) {
    expect(await settled(service, table)).toBe("none");
    now += 24 * 60 * 60_000;
    expect(await ask(service, table)).toBe("none");
  }
  expect(await ask(serviceWith(fake.driver, { available: () => false }), await point())).toBe("none");
  vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", "not an address");
  expect(previewBasemaps().light).toBeNull();
  expect(await ask(service, await point())).toBe("none");
  vi.unstubAllEnvs();
  expect(fake.drawn).toEqual([]);
});

it.each([
  ["the basemap does not load", { failed: "The basemap could not be loaded." }],
  ["a request was given up on", { abandoned: ["tiles.example"] }],
  ["it was drawn on another style", { said: { style: "https://other.example/style.json" } }],
  ["a shape is missing", { said: { shapes: 0 } }],
  ["it is another table's", { said: { table: "another" } }],
])("keeps no picture when %s, tries once more, then leaves it for a while", async (_, change) => {
  const { driver, drawn } = browser(change), service = serviceWith(driver), table = await point();
  expect(await ask(service, table)).toBe("making"); await service.drain();
  // Another table's picture waits too: the same basemap would fail it.
  const other = await point(2);
  expect(await ask(service, other)).toBe("making"); await service.drain();
  expect(drawn).toHaveLength(1);
  now += 30_000;
  expect(await ask(service, table)).toBe("making");
  for (let i = 0; i < 2; i += 1) { service.tick(); await service.drain(); now += 30_000; await ask(service, table); }
  expect(await ask(service, table)).toBe("none");
  expect(files()).toEqual([]);
  const tried = drawn.filter((one) => one.table === table.id).length;
  expect(tried).toBe(2);
  now += 10 * 60_000;
  expect(await ask(service, table)).toBe("making");
});

it("keeps nothing of a table that changed or was deleted while its picture was made", async () => {
  const scope = testAccountScope();
  for (const happens of [
    (table: DataTable) => { metadataDb().prepare("UPDATE data_tables SET file = 'tables/new.parquet' WHERE id = ?").run(table.id); },
    (table: DataTable) => removeTable(scope, table.name),
    () => { metadataDb().prepare("UPDATE accounts SET status = 'deleting' WHERE id = ?").run(OWNER); },
  ]) {
    const table = await point(), fake = browser({ meanwhile: () => happens(table) }), service = serviceWith(fake.driver);
    expect(await ask(service, table)).toBe("making"); await service.drain();
    expect(fake.drawn).toHaveLength(1);
    expect(files()).toEqual([]);
    expect(service.heldForTests()).toMatchObject({ wanted: [], setbacks: [] });
  }
});

it("shows no picture of the data a table had before, and removes it with the file", async () => {
  const { driver, drawn } = browser(), service = serviceWith(driver), table = await point();
  await settled(service, table);
  const changed = { ...table, file: `tables/${(await point(5)).id}.parquet` };
  metadataDb().prepare("UPDATE data_tables SET file = ? WHERE id = ?").run(changed.file, table.id);
  expect(await ask(service, changed)).toBe("making");
  expect(await settled(service, changed)).toBe("picture");
  expect(drawn).toHaveLength(2);
  await removeTable(testAccountScope(), table.name);
  await vi.waitFor(() => expect(files().filter((name) => name.includes(path.basename(changed.file, ".parquet")))).toEqual([]));
});

const image = (driver: RenderDriver, background: boolean) => renderMapImage(testAccountScope(), {
  mapId: "map", definition: cardDefinition({ lng: 0, lat: 0, zoom: 1 }, "light"), credential: "fixture", baseUrl: ORIGIN, driver, background, budgetMs: 5_000,
});
const other = (begun: string[], name: string, until?: Promise<unknown>): RenderDriver => ({ launch: async () => ({
  render: async () => { begun.push(name); await until; return { png: new Uint8Array([2]) }; }, close: async () => {}, kill: () => {} }) });

it.each([["1"], ["2"], ["3"]])("with ten table pictures waiting and %s places, a map's picture and an export are begun next, and the one under way gives way", async (places) => {
  process.env.DEZFIL_EXPORT_RENDER_CONCURRENCY = places;
  for (const background of [true, false]) {
    const fake = browser(), service = serviceWith(fake.driver), tables: DataTable[] = [];
    for (let i = 0; i < 10; i += 1) tables.push(await point(i));
    fake.hold();
    for (const table of tables) await ask(service, table);
    await vi.waitFor(() => expect(fake.drawn).toHaveLength(1));
    const begun: string[] = [];
    await image(other(begun, "image"), background);
    expect(begun).toEqual(["image"]);
    await service.drain();
    // Nothing of it was kept, nothing counts against it, and it comes later.
    expect(files()).toEqual([]);
    expect(fake.drawn).toHaveLength(1);
    fake.release();
    expect(await settled(service, tables[0])).toBe("picture");
    expect(renderQueueState()).toEqual({ active: 0, waiting: 0 });
    await unlink(path.join(process.env.DEZFIL_DATA_DIR!, TABLE_PICTURE_FOLDER, files()[0])).catch(() => {});
    for (const name of files()) await unlink(path.join(process.env.DEZFIL_DATA_DIR!, TABLE_PICTURE_FOLDER, name));
    service.clear();
  }
});

it("puts one that was cut off at the end of the line, so that a slow table holds up no other and has its turns", async () => {
  const fake = browser(), service = serviceWith(fake.driver), [slow, slower, quick, last] = [await point(1), await point(2), await point(3), await point(4)];
  const slows = new Set([slow.id, slower.id]), all = [slow, slower, quick, last];
  // Another image asks for a place whenever a slow table is drawn, and their cards ask on.
  for (let turn = 1; turn <= 8; turn += 1) {
    const waiting = all.filter(({ id }) => !fake.drawn.some(({ table }) => table === id) || slows.has(id));
    fake.hold();
    for (const table of waiting) await ask(service, table);
    service.tick();
    await vi.waitFor(() => expect(fake.drawn).toHaveLength(turn));
    if (slows.has(fake.drawn[turn - 1].table)) await image(other([], "image"), false);
    else fake.release();
    await service.drain();
  }
  const names = new Map([[slow.id, "slow"], [slower.id, "slower"], [quick.id, "quick"], [last.id, "last"]]);
  expect(fake.drawn.map(({ table }) => names.get(table))).toEqual(["slow", "slower", "quick", "last", "slow", "slower", "slow", "slower"]);
  fake.release();
  for (const table of all) expect(await settled(service, table), names.get(table.id)).toBe("picture");
});

it("leaves none of many out: each is made in the order it was asked for, however many wait", async () => {
  const fake = browser(), service = serviceWith(fake.driver), table = await point();
  fake.hold();
  expect(await ask(service, table)).toBe("making");
  // Far more than one screen shows, asked for by many people at once.
  const others = Array.from({ length: 400 }, (_, i) => ({ ...table, id: `t${i}` }));
  vi.spyOn(passes, "tableStands").mockReturnValue(true);
  for (const one of others) expect(service.want(one, OWNER, "light")).toBe("making");
  expect(service.heldForTests().wanted.map((name) => name.split(".")[0])).toEqual([table.id, ...others.map(({ id }) => id)]);
  service.clear(); fake.release();
});

it("is not begun while an image is drawn, a map's picture is due, or a published map is drawn or waited for", async () => {
  const fake = browser(), table = await point(), begun: string[] = [], queue = { due: true };
  vi.spyOn(maps, "activePictureService").mockReturnValue({ queue } as ReturnType<typeof maps.activePictureService>);
  // Not a row is read of it either.
  const read = vi.spyOn(sample, "tableShapes");
  const service = serviceWith(fake.driver, { mapsDue: undefined });
  await ask(service, table); await service.drain();
  expect(fake.drawn).toEqual([]);
  queue.due = false;
  const place = drawingLine().stand("a map");
  service.tick(); await service.drain();
  expect(fake.drawn).toEqual([]);
  place.leave();
  const done = Promise.withResolvers<void>(), drawing = image(other(begun, "export", done.promise), false);
  await vi.waitFor(() => expect(begun).toHaveLength(1));
  service.tick(); await service.drain();
  expect(fake.drawn).toEqual([]);
  expect(read).not.toHaveBeenCalled();
  done.resolve(); await drawing;
  await vi.waitFor(() => expect(renderQueueState().active).toBe(0));
  service.tick(); await service.drain();
  expect(fake.drawn).toHaveLength(1);
});
