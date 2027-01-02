import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { appendFileSync, copyFileSync, readdirSync, statSync, utimesSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AccountScope } from "@/lib/auth/scope";
import { dataDir } from "@/lib/config";
import { decodeDrawing } from "@/lib/drawing-wire/decode";
import { DRAWING_TYPE } from "@/lib/drawing-wire/format";
import { differenceOf } from "@/lib/drawing-wire/same";
import { resetQueryInstance } from "@/lib/duckdb";
import type { LayerRenderData } from "@/lib/layer-render";
import { updateLayer } from "@/lib/layer-service";
import { ownMapWithLayers } from "@/lib/map-service";
import { metadataDb } from "@/lib/metadata/db";
import type { Layer } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { instanceSettingsFixture } from "../../../test-support/instance-settings";
import { buildTemplate, writeShippedFolder, type TemplateFiles } from "../../../test-support/templates/builder";
import { copyTemplate } from "./copy";
import { drawReadyDrawings, type DrawnLayer } from "./draw-ready";
import { readTemplateMap } from "./map-read";
import { checksumOf, digestsForTests, forgetReadyDrawings, readyFile, type ReadyIndex } from "./ready-drawings";

/**
 * A layer that draws what a shipped template's layer draws is answered with
 * the drawing the image holds, to a page that reads the compact form: the
 * template's own layer, and a copy's for as long as it is drawn the same way.
 * Every change to what it draws has it drawn again, and no one reads through
 * a drawing what they could not read without it.
 *
 * The image here holds three fixture templates. Ada owns the copies; Bob reads
 * her maps where a case shares them.
 */
const around = { ...process.env };
const CELLS = { type: "hexbin", cellKm: 3, aggregate: { fn: "sum", attribute: "riders" } } as const;
let image: string, plan: DrawnLayer[], index: ReadyIndex;
let f: ReturnType<typeof instanceSettingsFixture>;
let ada: AccountScope;

/** More layers on the stations. */
const adding = (fill: (add: (id: string, name: string, changed: Record<string, unknown>) => void) => void) => (files: TemplateFiles) => {
  const layers = files.documents.get("maps/map.json")!.layers as Record<string, unknown>[];
  const stations = layers.find((layer) => layer.id === "layer-stations")!;
  fill((id, name, changed) => layers.push({ ...structuredClone(stations), id: `layer-${id}`, name, ordinal: layers.length, ...changed }));
  files.documents.get("maps/map.json")!.legendOrder = null;
};
/** Under a range the canvas applies, as cells, with a filter of the query, and
 * one that tells the hour. */
const more = adding((add) => {
  add("busy", "Busy", { filters: [{ field: "riders", kind: "range", min: 100, max: null }] });
  add("cells", "Cells", { viz: CELLS });
  add("named", "Named", { sql: "SELECT s.name, s.riders, s.geom FROM stations s JOIN districts ON ST_Contains(districts.geom, s.geom) ORDER BY riders",
    filters: [{ field: "name", kind: "values", values: ["Hill", "Park", "Docks"] }] });
  add("now", "Now", { sql: "SELECT *, now() AS read_at FROM stations" });
});
/** One whose text shows its tables only to the engine. */
const hiding = adding((add) => add("hidden", "Hidden", { sql: "SELECT s.* FROM (stations s JOIN districts d ON ST_Contains(d.geom, s.geom)) ORDER BY riders" }));

beforeAll(async () => {
  image = await mkdtemp(path.join(process.cwd(), ".tmp-test-ready-drawings-"));
  const built = [
    await buildTemplate(path.join(image, "built", "map"), { id: "harbour-stations", edit: more }),
    await buildTemplate(path.join(image, "built", "workflow"), { kind: "workflow", id: "busy-stations" }),
    await buildTemplate(path.join(image, "built", "hiding"), { id: "hidden-stations", edit: hiding }),
  ];
  await writeShippedFolder(path.join(image, "templates"), built);
  // The engine starts from the application's own folder.
  await symlink(path.join(process.cwd(), "src"), path.join(image, "src"));
  await mkdir(path.join(image, ".next"));
  await writeFile(path.join(image, ".next", "BUILD_ID"), "one build\n");
  f = instanceSettingsFixture(); resetQueryInstance(); inImage();
  plan = [];
  index = await drawReadyDrawings(testAccountScope(f.db, "builder"), drawings(), "one build", (drawn) => plan.push(drawn));
  leave();
});
afterAll(async () => { await rm(image, { recursive: true, force: true }); });
beforeEach(() => { f = instanceSettingsFixture(); resetQueryInstance(); inImage(); ada = testAccountScope(f.db, "ada"); });
afterEach(async () => { leave(); await rm(drawings("another"), { recursive: true, force: true }); });

const drawings = (...at: string[]) => path.join(image, "template-drawings", ...at);
const inImage = () => { vi.spyOn(process, "cwd").mockReturnValue(image); vi.stubEnv("NODE_ENV", "production"); forgetReadyDrawings(); };
function leave() {
  vi.restoreAllMocks(); vi.unstubAllEnvs(); forgetReadyDrawings(); resetQueryInstance(); f.close();
  if (around.TZ === undefined) delete process.env.TZ; else process.env.TZ = around.TZ;
}

const PAGE = { accept: `${DRAWING_TYPE}, application/json`, "accept-encoding": "gzip, br" };
async function ask(id: string, headers: Record<string, string> = PAGE, account = "ada") {
  const { GET } = await import("@/app/api/layers/[id]/render/route");
  const response = await GET(testAccountRequest(new Request(`http://instance.test/api/layers/${id}/render`, { headers }), undefined, account), { params: Promise.resolve({ id }) });
  return { response, status: response.status, ready: response.headers.get("content-type") === DRAWING_TYPE, tag: response.headers.get("etag") };
}
async function bodyOf(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = Buffer.from(await response.arrayBuffer());
  const { brotliDecompressSync, gunzipSync } = await import("node:zlib"), coding = response.headers.get("content-encoding");
  return new Uint8Array(coding === "br" ? brotliDecompressSync(bytes) : coding === "gzip" ? gunzipSync(bytes) : bytes);
}
/** An answer with its features in an order of their own: rows that nobody
 * ordered come as the engine has them done. */
function inOrder(answer: LayerRenderData): LayerRenderData {
  const { features } = answer.geojson as { features: { geometry: { coordinates: unknown } }[] };
  const where = (feature: (typeof features)[number]) => (feature.geometry.coordinates as unknown[]).flat(3).map((n) => (n as number).toFixed(5)).join();
  return { ...answer, geojson: { type: "FeatureCollection", features: [...features].sort((a, b) => (where(a) < where(b) ? -1 : 1)) } };
}
/** A ready drawing and the JSON of the same layer, which say the same. */
async function readyAsJson(id: string, account = "ada") {
  const page = await ask(id, PAGE, account), client = await ask(id, { accept: "application/json" }, account);
  expect([page.status, page.ready, client.status, client.ready]).toEqual([200, true, 200, false]);
  const read = decodeDrawing((await bodyOf(page.response)).buffer, id);
  const json = await client.response.json() as LayerRenderData;
  expect(differenceOf(inOrder(read), inOrder(json))).toBeNull();
  return { tag: page.tag!, read };
}

const TEMPLATE = "template.harbour-stations.1";
const part = (name: string) => `${TEMPLATE}.layer.layer-${name}`;
/** A copy's layers by name. */
async function copied(id = "harbour-stations", scope = ada): Promise<Record<string, Layer>> {
  const copy = await copyTemplate(scope, id);
  const map = metadataDb().prepare("SELECT id FROM maps WHERE project_id = ?").get(copy.project.id) as { id: string };
  return Object.fromEntries(ownMapWithLayers(scope, map.id).layers.map((layer) => [layer.name, layer]));
}
const change = (layer: Layer, fields: Parameters<typeof updateLayer>[2], scope = ada) =>
  updateLayer(scope, layer.id, fields, { expectedRevision: readDocumentRevision({ kind: "map", id: layer.mapId })!.editRevision });

describe("the image's drawings", () => {
  it("holds every layer that draws the same each time, and says why one is missing", () => {
    expect(plan.filter(({ why }) => why).map(({ layer, bytes, packed, why }) => [layer, bytes, packed, why])).toEqual([
      ["Now", 0, 0, "Its query does not give the same rows each time."],
      ["Hidden", 0, 0, "Its query reads something else than the template's tables, or in a way that hides them."],
    ]);
    expect(index.drawings).toHaveLength(9);
    for (const { file } of index.drawings) expect(statSync(drawings(readyFile(file))).size).toBeGreaterThan(0);
    expect(readdirSync(drawings())).toHaveLength(1 + new Set(index.drawings.map(({ file }) => file)).size);
  });
  it("holds none of a layer whose sliders decide its rows, since it is too large without them", async () => {
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "5");
    const told: DrawnLayer[] = [];
    await drawReadyDrawings(ada, drawings("another"), "one build", (drawn) => told.push(drawn));
    expect(told.find(({ layer }) => layer === "Busy")).toMatchObject({ bytes: 0, why: "It is too large to be drawn without its sliders' filters." });
    expect(told.find(({ layer }) => layer === "Named")!.bytes).toBeGreaterThan(0);
  });
  it("leaves out a layer the engine cannot read, and draws the others", async () => {
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "0.000001");
    const told: DrawnLayer[] = [];
    expect((await drawReadyDrawings(ada, drawings("another"), "one build", (drawn) => told.push(drawn))).drawings).toEqual([]);
    expect(told.every(({ why }) => why)).toBe(true);
  });
  it("leaves a folder with something else in it alone", async () => {
    await mkdir(drawings("another"));
    await writeFile(drawings("another", "notes.txt"), "mine");
    await expect(drawReadyDrawings(ada, drawings("another"), "one build")).rejects.toThrow("notes.txt");
    expect(readdirSync(drawings("another"))).toEqual(["notes.txt"]);
  });
});

describe("a template's layer", () => {
  it("is answered with its drawing, which is what its JSON says", async () => {
    for (const name of ["stations", "districts", "busy", "cells", "named"]) await readyAsJson(part(name));
    for (const { id } of readTemplateMap(ada, "template.busy-stations.1.map").layers) await readyAsJson(id);
  });
  it("is kept by the browser under the drawing's tag, and confirmed after the access check alone", async () => {
    const { response, tag } = await ask(part("stations"));
    expect([response.headers.get("cache-control"), response.headers.get("vary"), response.headers.get("content-encoding")]).toEqual(["private, no-cache", "accept, accept-encoding", "br"]);
    const again = await ask(part("stations"), { ...PAGE, "if-none-match": tag! });
    expect([again.status, again.tag, (await again.response.arrayBuffer()).byteLength]).toEqual([304, tag, 0]);
    const stranger = await ask(part("stations").replace(".1.", ".2."), { ...PAGE, "if-none-match": tag! });
    expect(stranger.status).toBe(404);
  });
  it("goes out packed as the browser takes it", async () => {
    for (const [takes, packed] of [["gzip, deflate", "gzip"], ["gzip, br;q=0", "gzip"], ["gzip;q=0", null], ["", null]] as const) {
      const { response, ready } = await ask(part("stations"), { accept: PAGE.accept, "accept-encoding": takes });
      expect([ready, response.headers.get("content-encoding")]).toEqual([true, packed]);
      expect(decodeDrawing((await bodyOf(response)).buffer, "x").featureCount).toBe(6);
    }
  });
  it("is JSON for everybody who does not ask for the compact form", async () => {
    for (const accept of ["*/*", "application/json", ""]) expect((await ask(part("stations"), { ...PAGE, accept })).ready).toBe(false);
  });
  it("is drawn where its query tells the hour or hides its table", async () => {
    const { ready, response } = await ask(part("now"));
    expect([ready, response.headers.get("cache-control")]).toEqual([false, "private, no-store"]);
    const hidden = await ask("template.hidden-stations.1.layer.layer-hidden");
    expect([hidden.ready, (await hidden.response.json()).featureCount]).toEqual([false, 6]);
  });
});

describe("a copy's layer", () => {
  it("is answered with the template's drawing, whatever its tables are called", async () => {
    for (const name of ["stations", "stations_2"]) {
      const layers = await copied();
      expect(layers.Stations.sql).toContain(name);
      for (const [layer, drawn] of [["Stations", "stations"], ["Districts", "districts"], ["Busy", "busy"], ["Cells", "cells"], ["Named", "named"]] as const) {
        const { tag, read } = await readyAsJson(layers[layer].id);
        expect([tag, read.layerId]).toEqual([(await ask(part(drawn))).tag, layers[layer].id]);
      }
    }
    for (const { id } of Object.values(await copied("busy-stations"))) await readyAsJson(id);
  });
  it("stays so under another colour, name or place of its sliders", async () => {
    const { Stations, Busy, Cells } = await copied();
    await change(Stations, { name: "Halts", style: { ...Stations.style, fill: { type: "constant", color: { r: 204, g: 0, b: 0, a: 1 } } } as Layer["style"] });
    await readyAsJson(Stations.id);
    await change(Busy, { filters: [{ field: "riders", kind: "range", min: 300, max: 400 }] });
    await readyAsJson(Busy.id);
    await change(Cells, { viz: { ...Cells.viz, fill: { type: "ramp", attribute: "value", palette: "Teal", steps: 5, method: "quantile", reverse: false } } as unknown as Layer["viz"] });
    await readyAsJson(Cells.id);
  });
  it.each<[string, string, Parameters<typeof updateLayer>[2], number]>([
    ["query", "Stations", { sql: "SELECT * FROM stations WHERE riders > 100" }, 4],
    ["query, by one word more", "Stations", { sql: "SELECT * FROM stations LIMIT 5" }, 5],
    ["filter of the query", "Named", { filters: [{ field: "name", kind: "values", values: ["Hill"] }] }, 1],
    ["slider, one that holds nothing back", "Busy", { filters: [{ field: "riders", kind: "range", min: null, max: null }] }, 6],
    ["type", "Stations", { viz: { type: "heatmap", weight: null, radiusPx: 30, intensity: 1 } as Layer["viz"] }, 6],
    ["cells' size", "Cells", { viz: { ...CELLS, cellKm: 100 } as Layer["viz"] }, 1],
  ])("is drawn again under another %s", async (_, name, fields, count) => {
    const layer = (await copied())[name];
    expect((await ask(layer.id)).ready).toBe(true);
    await change(layer, fields);
    const { ready, response } = await ask(layer.id);
    expect(ready).toBe(false);
    expect(await response.json()).toMatchObject({ ok: true, featureCount: count });
  });
  it("is drawn again with the properties it carries then", async () => {
    const { Stations } = await copied();
    await change(Stations, { tooltip: ["name"], popup: [] });
    const { ready, response } = await ask(Stations.id);
    expect(ready).toBe(false);
    expect(Object.keys((await response.json()).geojson.features[0].properties)).toEqual(["name", "riders"]);
  });
  it("is answered with the drawing of what it draws now, where there is one", async () => {
    const { Stations, Busy } = await copied();
    await change(Stations, { sql: "SELECT * FROM districts" });
    expect((await readyAsJson(Stations.id)).tag).toBe((await ask(part("districts"))).tag);
    await change(Busy, { filters: [] });
    const { tag, read } = await readyAsJson(Busy.id);
    expect([tag, read.liveFiltered]).toEqual([(await ask(part("stations"))).tag, undefined]);
  });
  it("is drawn from its own table once that holds something else, of the same size too", async () => {
    const { Stations } = await copied();
    const tables = metadataDb().prepare("SELECT name, file FROM data_tables").all() as { name: string; file: string }[];
    const file = (name: string) => path.join(dataDir(), tables.find((table) => table.name === name)!.file);
    await readyAsJson(Stations.id);
    const { size } = statSync(file("stations"));
    copyFileSync(file("districts"), file("stations"));
    appendFileSync(file("stations"), Buffer.alloc(Math.max(0, size - statSync(file("stations")).size)));
    utimesSync(file("stations"), new Date(), new Date(Date.now() + 5_000));
    expect((await ask(Stations.id)).ready).toBe(false);
  });
  it("is not read through the drawing by somebody its tables are not shared with", async () => {
    const { Stations } = await copied();
    testAccountScope(f.db, "bob");
    const { project_id: project } = metadataDb().prepare("SELECT project_id FROM maps WHERE id = ?").get(Stations.mapId) as { project_id: string };
    expect((await ask(Stations.id, PAGE, "bob")).status).toBe(404);
    metadataDb().prepare("INSERT INTO project_people VALUES (?, 'bob', 'viewer', ?)").run(project, new Date().toISOString());
    await readyAsJson(Stations.id, "bob");
    metadataDb().prepare("DELETE FROM project_datasets WHERE project_id = ?").run(project);
    const tag = (await ask(Stations.id)).tag!;
    const { ready, status, response } = await ask(Stations.id, { ...PAGE, "if-none-match": tag }, "bob");
    expect([ready, status]).toEqual([false, 200]);
    expect(await response.json()).toMatchObject({ ok: false, error: { code: "sql_error" } });
  });
  it("is not taken for the template's by the table's name alone", async () => {
    await copied();
    const mine = testAccountScope(f.db, "bob"), { Districts } = await copied("harbour-stations", mine);
    // The same words over a table that has the other one's name.
    metadataDb().prepare("UPDATE data_tables SET name = CASE name WHEN 'stations' THEN 'swapped' ELSE name END WHERE owner_id = 'bob'").run();
    metadataDb().prepare("UPDATE data_tables SET name = 'stations' WHERE owner_id = 'bob' AND name = 'districts'").run();
    metadataDb().prepare("UPDATE data_tables SET name = 'districts' WHERE owner_id = 'bob' AND name = 'swapped'").run();
    const { ready, response } = await ask(Districts.id, PAGE, "bob");
    expect(ready).toBe(false);
    expect(await response.json()).toMatchObject({ ok: true, geometryType: "POINT", featureCount: 6 });
  });
  it("reads only files that could be a drawn table for their content, each once", async () => {
    const { Stations } = await copied();
    await ask(Stations.id); await ask(Stations.id);
    expect(digestsForTests()).toHaveLength(1);
    // A file that is gone once it is opened, as this folder is no file.
    await mkdir(path.join(dataDir(), "gone.parquet"));
    expect(await checksumOf("gone.parquet", [statSync(path.join(dataDir(), "gone.parquet")).size])).toBeNull();
  });
});

describe("a server the drawings are not for", () => {
  const drawn = async () => { forgetReadyDrawings(); return !(await ask(part("stations"))).ready; };
  it("draws the layer itself", async () => {
    expect(await drawn()).toBe(false);
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "5");
    const over = await ask(part("stations"));
    expect(await over.response.json()).toMatchObject({ ok: false, error: { code: "render_cap_exceeded" } });
    // The cells hold the six stations between them, which are past this cap.
    expect(index.drawings.filter(({ features, held }) => held > features).map(({ held, tooLarge }) => [held, tooLarge])).toEqual([[6, false]]);
    const cells = await ask(part("cells"));
    expect([cells.ready, await cells.response.json()]).toMatchObject([false, { ok: true, tooLargeFor: expect.arrayContaining(["arc"]) }]);
    leave(); f = instanceSettingsFixture(); inImage(); testAccountScope(f.db, "ada");
    vi.stubEnv("NODE_ENV", "development");
    expect(await drawn()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(await drawn()).toBe(false);
    process.env.TZ = "Asia/Tehran";
    expect(await drawn()).toBe(true);
    process.env.TZ = around.TZ ?? "UTC";
  });
  it("of another build, without its files or without any", async () => {
    await writeFile(path.join(image, ".next", "BUILD_ID"), "another build");
    expect(await drawn()).toBe(true);
    await writeFile(path.join(image, ".next", "BUILD_ID"), "one build");
    expect(await drawn()).toBe(false);
    const entry = index.drawings.find(({ features, columns }) => features === 6 && columns.includes("opened"))!;
    const whole = await readFile(drawings(readyFile(entry.file)));
    await rm(drawings(readyFile(entry.file)));
    expect(await drawn()).toBe(true);
    await writeFile(drawings(readyFile(entry.file)), "no drawing");
    forgetReadyDrawings();
    expect((await ask(part("stations"), { accept: PAGE.accept, "accept-encoding": "gzip" })).ready).toBe(false);
    await writeFile(drawings(readyFile(entry.file)), whole);
    const list = await readFile(drawings("index.json"));
    await rm(drawings("index.json"));
    expect(await drawn()).toBe(true);
    await writeFile(drawings("index.json"), list);
    expect(await drawn()).toBe(false);
  });
});
