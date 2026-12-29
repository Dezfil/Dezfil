import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { resetQueryInstance } from "@/lib/duckdb";
import * as extentService from "@/lib/extent-service";
import { ingestFile } from "@/lib/ingest/ingest";
import * as layerService from "@/lib/layer-service";
import { createMap, updateMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { Layer, MapRecord } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { DataTable } from "@/lib/metadata/tables";
import type { MapPreview } from "@/lib/publish/map-preview";
import { publishMap, resetPublishCache } from "@/lib/publish/publish-service";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { fileDataset, shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { defaultViz } from "@/lib/viz";
import * as widgetService from "@/lib/widget-service";
import type { MapWidget } from "@/lib/widgets";
import type { AccountScope } from "./scope";

/**
 * Who sees what in the preview of a shared map, through the routes. Ada files
 * `roads` in her project P, where Bob is an editor and Vic a viewer, and keeps
 * `parks` to herself. Bob has a `roads` and a `parks` of his own, and `rails`,
 * which Ada cannot reach. Cyd belongs to nothing. Ada's map in P draws
 * `roads`, `parks`, both together, and Bob's `rails`. Every row names its
 * owner.
 *
 * The person who looks counts, never the map's owner: what is not theirs to
 * read is missing for them, whoever looked before.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let scopes: Record<string, AccountScope>;
let tables: Record<string, DataTable>;
let map: MapRecord;
let layers: Record<"roads" | "parks" | "both" | "rails", Layer>;

const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "map-preview-reach-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetTileBuilds();
  scopes = Object.fromEntries(["ada", "bob", "vic", "cyd"].map((id) => [id, testAccountScope(undefined, id)]));
  tables = {};
  for (const [owner, name, rows] of [["ada", "roads", 3], ["ada", "parks", 3], ["bob", "roads", 2], ["bob", "parks", 2], ["bob", "rails", 2]] as const) {
    const file = path.join(directory, `${owner}-${name}.csv`);
    await writeFile(file, `sentinel,size,lon,lat\n${Array.from({ length: rows }, (_, i) => `${owner} ${name},${i},${i + 1},2`).join("\n")}\n`);
    tables[`${owner}.${name}`] = await ingestFile(scopes[owner], file, `${name}.csv`);
  }
  shareProject("ada", "P", [["bob", "editor"], ["vic", "viewer"]], [tables["ada.roads"].id]);
  map = createMap(scopes.ada, "Survey", "P");
  const add = (name: string, sql: string) => layerService.createLayer(scopes.ada, map.id, { name, sql }, revision());
  layers = {
    roads: await add("Roads", "SELECT * FROM roads"),
    parks: await add("Parks", "SELECT * FROM parks"),
    both: await add("Both", "SELECT r.sentinel || ' and ' || p.sentinel AS sentinel, r.geometry FROM roads r JOIN parks p USING (size)"),
    rails: await layerService.createLayer(scopes.bob, map.id, { name: "Rails", sql: "SELECT * FROM bob.rails" }, revision()),
  };
  const count = (id: string, layerId: string): MapWidget => ({ id, type: "formula", layerId, title: id, field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true });
  updateMap(scopes.ada, map.id, { widgetsPublished: true, widgets: [count("roads", layers.roads.id), count("parks", layers.parks.id)] }, revision());
});
afterEach(async () => {
  await tileBuildsSettled();
  vi.restoreAllMocks();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetTileBuilds(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
/** One request, by an account or, with none named, signed out. */
async function call(account: string | null, module: Promise<Record<string, unknown>>, url: string, params: Record<string, string>, body?: unknown) {
  const request = new Request(`http://instance.test${url}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const response = await ((await module)[request.method] as Handler)(account ? testAccountRequest(request, undefined, account) : socketRequest(request), { params: Promise.resolve(params) });
  const text = await response.text();
  return { status: response.status, caching: response.headers.get("cache-control"), text, body: response.headers.get("content-type")?.includes("json") ? JSON.parse(text) as unknown : null };
}
const preview = (account: string | null, id = map.id) => call(account, import("@/app/api/maps/[id]/preview/route"), `/api/maps/${id}/preview`, { id });
const numbers = (account: string | null, id = map.id) => call(account, import("@/app/api/maps/[id]/widget-values/route"), `/api/maps/${id}/widget-values`, { id }, { preview: true });
const drawing = (account: string | null, id = layers.roads.id) => call(account, import("@/app/api/layers/[id]/render/route"), `/api/layers/${id}/render`, { id }, { preview: true });
const extent = (account: string | null, id = layers.roads.id) => call(account, import("@/app/api/layers/[id]/extent/route"), `/api/layers/${id}/extent`, { id }, { preview: true });
const tile = (account: string | null, id = layers.roads.id) =>
  call(account, import("@/app/api/layers/[id]/tiles/[z]/[x]/[y]/route"), `/api/layers/${id}/tiles/0/0/0`, { id, z: "0", x: "0", y: "0" });
const satellite = (account: string | null) => call(account, import("@/app/api/basemaps/satellite/route"), "/api/basemaps/satellite", {});

/** What a preview drew, layer by layer: the sentinels of its rows, or why not. */
function drawn({ body }: { body: unknown }) {
  const view = body as MapPreview;
  return { layers: Object.fromEntries(view.layers.map(({ name, render }) => [name, render.ok
    ? [...new Set((render.geojson as { features: { properties: { sentinel: string } }[] }).features.map((f) => f.properties.sentinel))] : render.error!.code])),
  missing: view.unavailableLayers.map((id) => view.layers.find((layer) => layer.id === id)!.name) };
}
const ofBob = { layers: { Roads: ["ada roads"], Parks: "sql_error", Both: "sql_error", Rails: ["bob rails"] }, missing: ["Parks", "Both"] };
const ofVic = { layers: { Roads: ["ada roads"], Parks: "sql_error", Both: "sql_error", Rails: "sql_error" }, missing: ["Parks", "Both", "Rails"] };
const ofAda = { layers: { Roads: ["ada roads"], Parks: ["ada parks"], Both: ["ada roads and ada parks"], Rails: "sql_error" }, missing: [] };
const withdraw = (account: string) => { metadataDb().prepare("DELETE FROM project_people WHERE project_id = 'P' AND account_id = ?").run(account); };

describe("the preview of somebody else's map", () => {
  it("draws what an Editor may read themselves, and says which layers are missing", async () => {
    const seen = await preview("bob");
    expect(drawn(seen)).toEqual(ofBob);
    // Neither the rows out of his reach nor his own datasets of those names.
    for (const row of ["ada parks", "bob parks", "bob roads"]) expect(seen.text).not.toContain(row);
  });

  it("gives a Viewer who asks the API their own reach", async () => {
    const seen = await preview("vic");
    expect(seen).toMatchObject({ status: 200, caching: "private, no-store" });
    expect(drawn(seen)).toEqual(ofVic);
    for (const row of ["ada parks", "bob "]) expect(seen.text).not.toContain(row);
  });

  it("shows the owner what readers get, and calls no failed layer theirs alone", async () => {
    const seen = await preview("ada");
    expect(drawn(seen)).toEqual(ofAda);
    const { unavailableLayers, ...view } = seen.body as MapPreview;
    const { token } = publishMap(scopes.ada, map.id, {}, revision());
    const link = await call(null, import("@/app/api/published/[token]/route"), `/api/published/${token}`, { token });
    expect(unavailableLayers).toEqual([]);
    expect(view).toEqual(link.body);
  });

  it("is each person's own, whoever asked before or asks at the same time", async () => {
    // Somebody with more of the data first, a published page among them.
    const { token } = publishMap(scopes.ada, map.id, {}, revision());
    await call(null, import("@/app/api/published/[token]/route"), `/api/published/${token}`, { token });
    expect(drawn(await preview("ada"))).toEqual(ofAda);
    expect(drawn(await preview("bob"))).toEqual(ofBob);
    expect(drawn(await preview("vic"))).toEqual(ofVic);
    // And the other way round, which must not leave the owner with less.
    expect(drawn(await preview("ada"))).toEqual(ofAda);
    const together = await Promise.all(["ada", "bob", "vic", "bob", "ada"].map((account) => preview(account)));
    expect(together.map(drawn)).toEqual([ofAda, ofBob, ofVic, ofBob, ofAda]);
  });

  it("counts, draws again and measures within the same reach", async () => {
    const counted = async (account: string) => ((await numbers(account)).body as { widgets: { id: string; value?: number; errorCode?: string }[] }).widgets.map((w) => w.value ?? w.errorCode);
    expect(await counted("ada")).toEqual([3, 3]);
    expect(await counted("bob")).toEqual([3, "sql_error"]);
    expect((await numbers("bob")).text).not.toMatch(/"parks" is not available|bob/);
    metadataDb().prepare("UPDATE layers SET viz = ? WHERE map_id = ?").run(JSON.stringify(defaultViz("heatmap")), map.id);
    expect((await drawing("ada", layers.parks.id)).body).toMatchObject({ ok: true, featureCount: 3 });
    expect((await drawing("bob", layers.parks.id)).body).toMatchObject({ ok: false, error: { code: "sql_error" } });
    expect((await drawing("bob", layers.parks.id)).text).not.toMatch(/ada parks|bob parks/);
    expect(await extent("ada", layers.parks.id)).toMatchObject({ status: 200, body: { kind: "extent", box: [1, 2, 3, 2] } });
    expect(await extent("bob", layers.parks.id)).toMatchObject({ status: 400, body: { error: { code: "sql_error" } } });
  });
});

describe("who does not reach the map", () => {
  const lanes = { preview, numbers, drawing, extent, tile };
  const never = { preview: () => preview("cyd", "never-existed"), numbers: () => numbers("cyd", "never-existed"), drawing: () => drawing("cyd", "never-existed"),
    extent: () => extent("cyd", "never-existed"), tile: () => tile("cyd", "never-existed") };

  it("is refused as for a map that never existed, on every request of the page", async () => {
    await preview("ada");
    for (const lane of Object.keys(lanes) as (keyof typeof lanes)[]) {
      const hidden = await lanes[lane]("cyd"), missing = await never[lane]();
      expect(hidden.status, lane).toBe(404);
      expect(hidden.body, lane).toEqual(missing.body);
    }
  });

  it("is asked to sign in when signed out, though the map is published", async () => {
    publishMap(scopes.ada, map.id, {}, revision());
    for (const [lane, ask] of Object.entries({ ...lanes, satellite })) expect((await ask(null)).status, lane).toBe(401);
  });

  it("is refused from the moment their access is withdrawn, between two requests", async () => {
    metadataDb().prepare("UPDATE layers SET viz = ? WHERE id = ?").run(JSON.stringify(defaultViz("heatmap")), layers.roads.id);
    for (const [lane, ask] of Object.entries(lanes)) if (lane !== "tile") expect((await ask("bob")).status, lane).toBe(200);
    withdraw("bob");
    for (const [lane, ask] of Object.entries(lanes)) expect((await ask("bob")).status, lane).toBe(404);
    // The project's other people keep theirs.
    expect((await preview("vic")).status).toBe(200);
  });

  it("is refused where access is withdrawn while the preview is drawn", async () => {
    const original = layerService.renderLayer;
    vi.spyOn(layerService, "renderLayer").mockImplementationOnce(async (...args) => {
      const answer = await original(...args);
      withdraw("bob");
      return answer;
    });
    const seen = await preview("bob");
    expect(seen.status).toBe(404);
    expect(seen.text).not.toContain("ada roads");
  });
});

describe("a dataset whose filing changes", () => {
  it("is missing from the next request on, and there again when it is filed", async () => {
    expect(drawn(await preview("bob")).layers.Roads).toEqual(["ada roads"]);
    unfileDataset("P", tables["ada.roads"].id);
    const without = await preview("bob");
    expect(drawn(without)).toMatchObject({ layers: { Roads: "sql_error" }, missing: ["Roads", "Parks", "Both"] });
    expect(without.text).not.toContain("ada roads");
    expect(((await numbers("bob")).body as { widgets: { errorCode?: string }[] }).widgets[0].errorCode).toBe("sql_error");
    fileDataset("P", tables["ada.roads"].id);
    fileDataset("P", tables["ada.parks"].id);
    expect(drawn(await preview("bob"))).toMatchObject({ layers: { Roads: ["ada roads"], Parks: ["ada parks"] }, missing: [] });
  });

  it("is drawn again without it where it is withdrawn while the preview is drawn", async () => {
    const original = layerService.renderLayer;
    vi.spyOn(layerService, "renderLayer").mockImplementationOnce(async (...args) => {
      const answer = await original(...args);
      unfileDataset("P", tables["ada.roads"].id);
      return answer;
    });
    const seen = await preview("bob");
    expect(drawn(seen).layers.Roads).toBe("sql_error");
    expect(seen.text).not.toContain("ada roads");
  });

  it("is in no number, drawing or extent where it is withdrawn while that is made", async () => {
    metadataDb().prepare("UPDATE layers SET viz = ? WHERE id = ?").run(JSON.stringify(defaultViz("heatmap")), layers.roads.id);
    const roads = tables["ada.roads"].id;
    const count = async () => ((await numbers("bob")).body as { widgets: { value?: number; errorCode?: string }[] }).widgets[0];
    expect(await count()).toMatchObject({ value: 3 });

    const { computeWidgetValues, renderLayerWithSelections } = widgetService, { layerExtent } = extentService;
    vi.spyOn(widgetService, "computeWidgetValues").mockImplementationOnce(async (...args) => {
      const answer = await computeWidgetValues(...args);
      unfileDataset("P", roads);
      return answer;
    });
    expect(await count()).toMatchObject({ errorCode: "sql_error" });

    fileDataset("P", roads);
    vi.spyOn(widgetService, "renderLayerWithSelections").mockImplementationOnce(async (...args) => {
      const answer = await renderLayerWithSelections(...args);
      expect(answer).toMatchObject({ ok: true, featureCount: 3 });
      unfileDataset("P", roads);
      return answer;
    });
    expect((await drawing("bob")).body).toMatchObject({ ok: false, error: { code: "sql_error" } });

    fileDataset("P", roads);
    vi.spyOn(extentService, "layerExtent").mockImplementationOnce(async (...args) => {
      const answer = await layerExtent(...args);
      expect(answer).toMatchObject({ box: [1, 2, 3, 2] });
      unfileDataset("P", roads);
      return answer;
    });
    expect(await extent("bob")).toMatchObject({ status: 400, body: { error: { code: "sql_error" } } });
  });
});

describe("a layer the preview's page draws from tiles", () => {
  it("is fetched at the app's own address, by who may read what the tiles hold", async () => {
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "1");
    await preview("bob");
    await tileBuildsSettled();
    const { render } = ((await preview("bob")).body as MapPreview).layers[0];
    expect(render).toMatchObject({ mode: "tiled", tiles: { state: "ready", url: expect.stringMatching(new RegExp(`^/api/layers/${layers.roads.id}/tiles/`)) } });
    expect((await tile("bob")).status).toBe(200);
    unfileDataset("P", tables["ada.roads"].id);
    expect((await tile("bob")).status).toBe(404);
    expect((await tile("ada")).status).toBe(200);
  });
});
