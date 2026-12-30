import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { socketRequest } from "@/lib/assistant/testing/socket-request";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer, updateLayer, type LayerRenderData } from "@/lib/layer-service";
import { createMap, updateMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { Layer, MapRecord, ViewerControls } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { observePictureChanges, observePictureDataChanges } from "@/lib/pictures/hooks";
import { publicationNamespacesForTests } from "@/lib/query/publication-namespace";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { toolRequest } from "@/lib/tools/request";
import { buildTools } from "@/lib/tools/tools";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { defaultViz } from "@/lib/viz";
import type { MapWidget } from "@/lib/widgets";
import type { MapPreview } from "./map-preview";
import { publicationViewsForTests } from "./publication-resolution";
import { publishMap, resetPublishCache, unpublishMap, type PublishSettings } from "./publish-service";
import { resetRateLimits } from "./rate-limit";
import type { ReaderWindow } from "./reader-window";

/**
 * A look at a map before it is public shows what publishing it now would.
 * Each case reads the preview, publishes with the same settings and opens the
 * link, and holds the two answers against each other whole: every field, the
 * addresses aside. The map has what a published answer is made of: live
 * filters, a docked timeline, cards, a computed layer, chosen and automatic
 * published fields, a hidden layer, and one that is too large to go out whole
 * and is drawn from tiles.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, ada: AccountScope, map: MapRecord;
let layers: Record<"places" | "chosen" | "cells" | "hidden" | "tiled", Layer>;

const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
const publish = (settings: PublishSettings = {}) => publishMap(ada, map.id, settings, revision()).token;
const card = (over: Partial<MapWidget>): MapWidget => ({ id: "w", type: "formula", layerId: null, title: "Card", field: null,
  agg: "count", aggField: null, unit: null, note: null, format: null, visible: true, ...over });

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
interface Answer { status: number; caching: string | null; tag: string | null; text: string; body: unknown }
async function answer(module: Promise<Record<string, unknown>>, request: Request, params: Record<string, string>): Promise<Answer> {
  const response = await ((await module)[request.method] as Handler)(request, { params: Promise.resolve(params) });
  const text = await response.text();
  return { status: response.status, caching: response.headers.get("cache-control"), tag: response.headers.get("etag"), text, body: text ? JSON.parse(text) : null };
}
const sent = (url: string, body?: unknown) => new Request(`http://instance.test${url}`, body === undefined ? {}
  : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** Asked signed in, as the map's owner. */
const signedIn = (module: Promise<Record<string, unknown>>, url: string, params: Record<string, string>, body?: unknown) =>
  answer(module, testAccountRequest(sent(url, body), undefined, "ada"), params);
/** Asked with nothing but the link. */
const byLink = (module: Promise<Record<string, unknown>>, url: string, params: Record<string, string>, body?: unknown) =>
  answer(module, socketRequest(sent(url, body)), params);

const preview = (query = "") => signedIn(import("@/app/api/maps/[id]/preview/route"), `/api/maps/${map.id}/preview${query}`, { id: map.id });
const opened = (token: string) => byLink(import("@/app/api/published/[token]/route"), `/api/published/${token}`, { token });
const lanes = {
  numbers: {
    preview: (state: object) => signedIn(import("@/app/api/maps/[id]/widget-values/route"), `/api/maps/${map.id}/widget-values`, { id: map.id }, { ...state, preview: true }),
    link: (token: string, state: object) => byLink(import("@/app/api/published/[token]/widget-values/route"), `/api/published/${token}/widget-values`, { token }, state),
  },
  drawing: {
    preview: (state: object, id = layers.cells.id) => signedIn(import("@/app/api/layers/[id]/render/route"), `/api/layers/${id}/render`, { id }, { ...state, preview: true }),
    link: (token: string, state: object, layerId = layers.cells.id) =>
      byLink(import("@/app/api/published/[token]/render/[layerId]/route"), `/api/published/${token}/render/${layerId}`, { token, layerId }, state),
  },
  extent: {
    preview: (state: object, id = layers.tiled.id) => signedIn(import("@/app/api/layers/[id]/extent/route"), `/api/layers/${id}/extent`, { id }, { ...state, preview: true }),
    link: (token: string, state: object, layerId = layers.tiled.id) =>
      byLink(import("@/app/api/published/[token]/extent/[layerId]/route"), `/api/published/${token}/extent/${layerId}`, { token, layerId }, state),
  },
};

/** A drawing with its features in one order: a computed layer's cells come in
 * whatever order the engine finds them. */
function ordered<T>(drawing: T): T {
  const features = (drawing as LayerRenderData).geojson as { features: unknown[] } | undefined;
  features?.features.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return drawing;
}
/** The view without the addresses, which are the one thing that differs, each
 * replaced by whether there is one and what comes after its path. */
function withoutAddresses(body: unknown): MapPreview {
  const view = structuredClone(body) as MapPreview;
  for (const { render } of view.layers) if (ordered(render).tiles?.url) render.tiles!.url = `tiles?${render.tiles!.url!.split("?")[1]}`;
  return view;
}
/** The preview and the public answer for the map as it stands. */
async function bothViews(settings: PublishSettings, query = "") {
  const { unavailableLayers, ...seen } = withoutAddresses((await preview(query)).body);
  const link = withoutAddresses((await opened(publish(settings))).body);
  return { seen, link, unavailableLayers };
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "map-preview-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "20");
  vi.stubEnv("DEZFIL_SATELLITE_URL", "https://imagery.example/{z}/{x}/{y}.jpg");
  vi.stubEnv("DEZFIL_SATELLITE_ATTRIBUTION", "© Imagery Provider");
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits(); resetTileBuilds();
  ada = testAccountScope(undefined, "ada");
  const rows = (count: number) => Array.from({ length: count }, (_, i) =>
    `place ${i},${i % 2 ? "town" : "city"},${i * 10},2024-0${1 + (i % 6)}-01,private ${i},${(i % 10) * 2},${Math.floor(i / 10) * 3}`).join("\n");
  for (const [name, count] of [["places", 12], ["many", 40], ["elsewhere", 1]] as const) {
    const file = path.join(directory, `${name}.csv`);
    await writeFile(file, `name,kind,score,seen,note,lon,lat\n${rows(count)}\n`);
    await ingestFile(ada, file, `${name}.csv`);
  }
  map = createMap(ada, "Survey");
  const add = (name: string, sql: string) => createLayer(ada, map.id, { name, sql }, revision());
  const change = (layer: Layer, fields: Parameters<typeof updateLayer>[2]) => updateLayer(ada, layer.id, fields, revision());
  layers = {
    places: await add("Places", "SELECT * FROM places"),
    chosen: await add("Chosen", "SELECT * FROM places WHERE score > 20"),
    cells: await add("Cells", "SELECT * FROM places"),
    hidden: await add("Hidden", "SELECT * FROM places"),
    tiled: await add("Tiled", "SELECT * FROM many"),
  };
  await change(layers.places, { filters: [{ field: "score", kind: "range", min: 10, max: 100 }, { field: "seen", kind: "timerange", min: "2024-01-01", max: "2024-05-01" }] });
  await change(layers.chosen, { publishedFields: ["name"], tooltip: ["name", "note"], popup: ["name"] });
  await change(layers.cells, { viz: defaultViz("hexbin") });
  await change(layers.hidden, { visible: false });
  await change(layers.tiled, { tooltip: ["kind"], popup: [], filters: [{ field: "score", kind: "range", min: 0, max: 390 }] });
  updateMap(ada, map.id, {
    basemap: "satellite",
    widgetsPublished: true,
    timeline: { layerId: layers.places.id, field: "seen", speed: 1 },
    widgets: [
      card({ id: "count", layerId: layers.places.id }),
      card({ id: "kinds", type: "category", layerId: layers.cells.id, field: "kind" }),
      card({ id: "scores", type: "histogram", layerId: layers.tiled.id, field: "score" }),
      card({ id: "behind", layerId: layers.hidden.id }),
      card({ id: "unseen", type: "category", layerId: layers.places.id, field: "note", visible: false }),
    ],
  }, revision());
});
afterEach(async () => {
  await tileBuildsSettled();
  vi.restoreAllMocks();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetTileBuilds(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

/** Both answers are drawn from the finished tiles. */
async function tilesReady() {
  await preview();
  await tileBuildsSettled();
}

describe("the preview of a draft", () => {
  it.each(["light", "dark"] as const)("is the public answer that publishing it %s would give, field for field", async (theme) => {
    await tilesReady();
    const { seen, link, unavailableLayers } = await bothViews({ theme }, `?theme=${theme}`);
    // The page has what the comparison is about, so equal is not equally empty.
    expect(seen).toMatchObject({ theme, timeline: { field: "seen", window: { max: "2024-05-01" } }, widgets: [{ id: "count" }, { id: "kinds" }, { id: "scores" }, { id: "behind" }] });
    expect(seen.layers.map((layer) => [layer.name, layer.render.ok, layer.render.mode, layer.liveFilters.length])).toEqual(
      [["Places", true, "inline", 2], ["Chosen", true, "inline", 0], ["Cells", true, "inline", 0], ["Tiled", true, "tiled", 1]]);
    expect(seen.layers[3].render.tiles).toMatchObject({ state: "ready", url: expect.stringMatching(/^tiles\?v=\d+$/) });
    expect({ ...seen, basemapUrl: null }).toEqual({ ...link, basemapUrl: null });
    expect(unavailableLayers).toEqual([]);
  });

  /** The controls of a publication, as the preview's address writes them. */
  const asked = (controls: object) => Object.entries(controls).map(([name, on]) => `viewerControls[${name}]=${on}`).join("&");
  const ALL: ViewerControls = { tilt: true, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true };

  it.each<[string, Partial<ViewerControls>]>([
    ...Object.keys(ALL).map((name): [string, Partial<ViewerControls>] => [`without ${name}`, { [name]: false }]),
    ["with every control stated on", ALL],
    ["with every control off", { tilt: false, fit: false, tooltips: false, tooltipButton: false, basemap: false, coords: false }],
  ])("is the public answer that publishing it %s would give, field for field", async (_, viewerControls) => {
    await tilesReady();
    for (const theme of ["light", "dark"] as const) {
      const { seen, link } = await bothViews({ theme, viewerControls }, `?theme=${theme}&${asked(viewerControls)}`);
      expect(seen).toMatchObject({ theme, viewerControls: { ...ALL, ...viewerControls } });
      expect({ ...seen, basemapUrl: null }).toEqual({ ...link, basemapUrl: null });
      unpublishMap(ada, map.id, revision());
    }
  });

  it("stores nothing of what it was asked with", async () => {
    await preview(`?theme=light&${asked({ tilt: false })}`);
    expect((await preview("?theme=light")).body).toMatchObject({ theme: "light", viewerControls: ALL });
    expect(withoutAddresses((await opened(publish())).body)).toMatchObject({ theme: "dark", viewerControls: ALL });
  });

  it("takes from a connected tool the set that publishing takes", async () => {
    const controls = { basemap: false, coords: false };
    const { url } = toolRequest(buildTools().find((tool) => tool.name === "preview_map")!, { id: map.id, theme: "light", viewerControls: controls }, "http://instance.test");
    expect((await preview(new URL(url).search)).body).toMatchObject({ theme: "light", viewerControls: { ...ALL, ...controls } });
  });

  it.each([
    ["alone, as if no set were stated", "viewerControls[theme]=false", ALL],
    ["with others", "viewerControls[theme]=true&viewerControls[coords]=false", { ...ALL, coords: false }],
  ])("takes the light and dark control that pages once had without a word, %s", async (_, query, shown) => {
    const { status, body } = await preview(`?theme=light&${query}`);
    expect([status, (body as MapPreview).viewerControls]).toEqual([200, shown]);
  });

  it.each([
    ["the retired control with a value that is neither on nor off", "viewerControls[theme]=dark", 'The "viewerControls.theme" field accepts true or false.'],
    ["a control there is not", "viewerControls[zoom]=false", 'The "viewerControls" field accepts tilt, fit, tooltips, tooltipButton, basemap, coords; not zoom.'],
    ["a name every object has", "viewerControls[__proto__]=false", 'The "viewerControls" field accepts tilt, fit, tooltips, tooltipButton, basemap, coords; not __proto__.'],
    ["a value that is neither on nor off", "viewerControls[tilt]=no", 'The "viewerControls.tilt" field accepts true or false.'],
    ["a set written in one parameter", 'viewerControls={"tilt":false}', 'The "viewerControls" parameter names one control at a time, as in viewerControls[tilt]=false.'],
    ["a control written with a dot", "viewerControls.tilt=false", 'The "viewerControls" parameter names one control at a time, as in viewerControls[tilt]=false.'],
  ])("refuses %s, for a live map as for a draft", async (_, query, message) => {
    for (const live of [false, true]) {
      if (live) publish();
      expect(await preview(`?${query}`)).toMatchObject({ status: 400, caching: "private, no-store", body: { error: { code: "invalid_request", message } } });
    }
  });

  it("is dark where no mode is given, as publishing is", async () => {
    await tilesReady();
    const { seen, link } = await bothViews({});
    expect(seen.theme).toBe("dark");
    expect({ ...seen, basemapUrl: null }).toEqual({ ...link, basemapUrl: null });
  });

  it("refuses a mode there is not", async () => {
    expect(await preview("?theme=sepia")).toMatchObject({ status: 400, caching: "private, no-store",
      body: { error: { code: "invalid_request", message: 'The "theme" parameter accepts "light" or "dark".' } } });
  });

  it("carries only what is shared: no hidden layer, no field that is not published", async () => {
    const { body, text } = await preview();
    const chosen = (body as MapPreview).layers.find((layer) => layer.name === "Chosen")!;
    expect(chosen.render.publishedFields).toEqual(["name"]);
    expect(chosen.tooltip).toEqual(["name"]);
    const features = (chosen.render.geojson as { features: { properties: object }[] }).features;
    expect(features.length).toBeGreaterThan(0);
    for (const { properties } of features) expect(Object.keys(properties)).toEqual(["name"]);
    expect(text).not.toContain(layers.hidden.id + '","name');
    expect((body as MapPreview).layers.map((layer) => layer.name)).not.toContain("Hidden");
  });

  it("says of a layer that fails what the public page says, and not the engine's words", async () => {
    metadataDb().prepare("UPDATE layers SET sql = 'SELECT geometry, notte FROM places' WHERE id = ?").run(layers.chosen.id);
    await tilesReady();
    const { seen, link, unavailableLayers } = await bothViews({});
    expect(seen.layers[1].render).toMatchObject({ ok: false, error: { code: "sql_error" } });
    expect(JSON.stringify(seen)).not.toContain("notte");
    expect(seen.layers).toEqual(link.layers);
    expect(unavailableLayers).toEqual([]);
  });

  it("refuses what the public page refuses: a layer that lists the owner's datasets", async () => {
    metadataDb().prepare("UPDATE layers SET sql = 'SELECT table_name, ST_Point(1, 2) AS geometry FROM information_schema.tables' WHERE id = ?").run(layers.chosen.id);
    await tilesReady();
    const { seen, link } = await bothViews({});
    expect(seen.layers[1].render.error?.code).toBe("catalogue_not_published");
    expect(JSON.stringify(seen)).not.toContain("elsewhere");
    expect(seen.layers).toEqual(link.layers);
  });
});

describe("the preview of a published map", () => {
  it("has the stored settings, whatever is asked for", async () => {
    await tilesReady();
    const token = publish({ theme: "light", viewerControls: { tilt: false, coords: false } });
    const { unavailableLayers, ...seen } = withoutAddresses((await preview("?theme=dark&viewerControls[tilt]=true&viewerControls[fit]=false")).body);
    expect(seen).toMatchObject({ theme: "light", viewerControls: { tilt: false, fit: true, basemap: true, coords: false } });
    expect({ ...seen, basemapUrl: null }).toEqual({ ...withoutAddresses((await opened(token)).body), basemapUrl: null });
    expect(unavailableLayers).toEqual([]);
  });

  it("names the link in none of its answers", async () => {
    await tilesReady();
    const token = publish();
    const answers = [
      await preview(),
      await lanes.numbers.preview({}), await lanes.numbers.preview({ selections: [{ widgetId: "kinds", kind: "exclude", values: ["town"] }] }),
      await lanes.drawing.preview({ selections: [{ field: "kind", kind: "values", values: ["town"] }] }),
      await lanes.extent.preview({}),
    ];
    for (const { status, text } of answers) {
      expect(status).toBe(200);
      expect(text).not.toContain(token);
      expect(text).not.toContain("/api/published");
      expect(text.toLowerCase()).not.toContain("token");
    }
    // What the page loads is named at the app's own addresses.
    const view = answers[0].body as MapPreview;
    expect(view.basemapUrl).toBe("/api/basemaps/satellite");
    expect(view.layers[3].render.tiles?.url).toMatch(new RegExp(`^/api/layers/${layers.tiled.id}/tiles/\\{z\\}/\\{x\\}/\\{y\\}\\?v=\\d+$`));
    expect(JSON.stringify((await opened(token)).body)).toContain(`/api/published/${token}/`);
  });
});

describe("what the preview's page asks next", () => {
  const february: ReaderWindow = { min: "2024-02-01T00:00:00.000", max: "2024-03-15T00:00:00.000" };
  const town = [{ widgetId: "kinds", kind: "exclude", values: ["town"] }];
  const low = [{ widgetId: "scores", kind: "range", min: 0, max: 120 }];

  it.each([
    ["as the map opens", {}],
    ["under a choice on a card", { selections: town }],
    ["under the reader's window", { timeline: february }],
    ["under a choice on a card nobody sees", { selections: [{ widgetId: "unseen", kind: "exclude", values: ["private 1"] }] }],
    ["under all of them", { selections: [...town, ...low], timeline: february }],
  ])("has the public page's numbers %s", async (_, state) => {
    const seen = await lanes.numbers.preview(state);
    expect(seen).toMatchObject({ status: 200, caching: "private, no-store", tag: null });
    expect((seen.body as { widgets: unknown[] }).widgets).toHaveLength(4);
    expect(seen.body).toEqual((await lanes.numbers.link(publish(), state)).body);
  });

  it("has numbers that move with the choice, so equal is not equally deaf", async () => {
    const count = async (state: object) => ((await lanes.numbers.preview(state)).body as { widgets: { value: number }[] }).widgets[0].value;
    expect(await count({ timeline: february })).toBeLessThan(await count({}));
  });

  it("has no numbers where the page shows no cards", async () => {
    updateMap(ada, map.id, { widgetsPublished: false }, revision());
    expect(await lanes.numbers.preview({})).toMatchObject({ status: 200, body: { widgets: [], layers: [] } });
    expect((await lanes.numbers.link(publish(), {})).status).toBe(404);
    expect((await lanes.drawing.preview({ selections: [] })).status).toBe(404);
  });

  it("says of a card that fails what the public page says", async () => {
    metadataDb().prepare("UPDATE layers SET sql = 'SELECT geometry, notte FROM places' WHERE id = ?").run(layers.places.id);
    const seen = await lanes.numbers.preview({});
    expect(seen.body).toMatchObject({ widgets: [{ id: "count", errorCode: "sql_error" }, {}, {}, {}] });
    expect(seen.text).not.toContain("notte");
    expect(seen.body).toEqual((await lanes.numbers.link(publish(), {})).body);
  });

  it.each([[[]], [[{ field: "kind", kind: "values", values: ["town"] }]]])("draws a computed layer again as the public page does, under %j", async (selections) => {
    const seen = await lanes.drawing.preview({ selections });
    expect(seen).toMatchObject({ status: 200, caching: "private, no-store", body: { ok: true, mode: "inline" } });
    expect(ordered(seen.body)).toEqual(ordered((await lanes.drawing.link(publish(), { selections })).body));
  });

  it.each(["heatmap", "cluster"] as const)("draws a %s again with the published fields alone", async (type) => {
    await updateLayer(ada, layers.cells.id, { viz: defaultViz(type), publishedFields: ["name"] }, revision());
    const seen = await lanes.drawing.preview({ selections: [] }), link = await lanes.drawing.link(publish(), { selections: [] });
    expect(seen.body).toMatchObject({ ok: true, publishedFields: ["name", "kind"], geojson: { features: expect.arrayContaining([expect.objectContaining({ properties: { name: "place 1", kind: "town" } })]) } });
    expect(seen.text).not.toContain("private 1");
    expect(ordered(seen.body)).toEqual(ordered(link.body));
  });

  it("answers for a hidden layer as for none, and for a field that is not shared as the page does", async () => {
    const token = publish(), foreign = { selections: [{ field: "note", kind: "values", values: ["private 1"] }] };
    for (const lane of [lanes.drawing, lanes.extent]) {
      expect((await lane.preview({}, layers.hidden.id)).status).toBe(404);
      expect((await lane.link(token, {}, layers.hidden.id)).status).toBe(404);
    }
    const seen = await lanes.drawing.preview(foreign), link = await lanes.drawing.link(token, foreign);
    expect(seen).toMatchObject({ status: 400, body: { error: { code: "field_not_published" } } });
    expect(seen.body).toEqual(link.body);
  });

  it.each([["whole", {}], ["under a choice on a card", { selections: low }]])("has the extent of a tiled layer %s", async (_, state) => {
    const seen = await lanes.extent.preview(state);
    expect(seen).toMatchObject({ status: 200, caching: "private, no-store", body: { kind: "extent" } });
    expect(seen.body).toEqual((await lanes.extent.link(publish(), state)).body);
  });

  it("has the extent under the reader's window in the place of the stored one", async () => {
    const seen = await lanes.extent.preview({ timeline: february }, layers.places.id);
    expect(seen.body).toEqual((await lanes.extent.link(publish(), { timeline: february }, layers.places.id)).body);
    expect(seen.body).not.toEqual((await lanes.extent.preview({}, layers.places.id)).body);
  });

  it("takes only what a published page sends", async () => {
    expect(await lanes.numbers.preview({ draft: card({ layerId: layers.places.id }) })).toMatchObject({ status: 400, body: { error: { code: "invalid_request" } } });
    expect(await lanes.extent.preview({ dims: [] })).toMatchObject({ status: 400, body: { error: { code: "invalid_request" } } });
    for (const lane of Object.values(lanes)) expect(await lane.preview({ timeline: { min: "soon", max: null }, selections: "all" })).toMatchObject({ status: 400 });
    const odd = await signedIn(import("@/app/api/maps/[id]/widget-values/route"), `/api/maps/${map.id}/widget-values`, { id: map.id }, { preview: "yes" });
    expect(odd).toMatchObject({ status: 400, body: { error: { message: 'The "preview" field accepts true or false.' } } });
  });
});

describe("a preview leaves no trace", () => {
  /** Every row of every table, the pictures' queue and the history among them,
   * but for the sign-in each of these requests comes with. */
  const stored = () => Object.fromEntries((metadataDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'auth_sessions' ORDER BY name").all() as { name: string }[])
    .map(({ name }) => [name, metadataDb().prepare(`SELECT * FROM "${name}"`).all()]));

  it.each(["a draft", "a published map"])("on %s: no row changes, no picture is asked for, nothing is kept", async (which) => {
    await tilesReady();
    if (which === "a published map") publish();
    await new Promise((resolve) => setImmediate(resolve));
    resetPublishCache();
    const asked: string[] = [], stops = [observePictureChanges(({ mapId }) => { asked.push(mapId); }), observePictureDataChanges((id) => { asked.push(id); })];
    const before = stored();
    expect(before.maps).toHaveLength(1);
    expect(Object.keys(before)).toEqual(expect.arrayContaining(["maps", "layers", "map_history", "map_pictures", "layer_tiles"]));
    for (const read of [await preview("?theme=light&viewerControls[tilt]=false"), await preview(), await lanes.numbers.preview({}), await lanes.drawing.preview({}), await lanes.extent.preview({})]) {
      expect(read).toMatchObject({ status: 200, caching: "private, no-store", tag: null });
    }
    await tileBuildsSettled();
    expect(stored()).toEqual(before);
    expect(asked).toEqual([]);
    // Nothing of it stands among the answers kept for published links.
    expect(publicationViewsForTests()).toEqual([]);
    expect(publicationNamespacesForTests()).toEqual([]);
    for (const stop of stops) stop();
  });
});
