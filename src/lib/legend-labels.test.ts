import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { EDIT_REVISION_HEADER } from "@/lib/edit-basis";
import { testClient } from "@/lib/mcp/test-client";
import { effectiveStyle, type LayerViz } from "@/lib/viz";
import type { FillPaint, LayerStyle } from "@/lib/style/style";
import { LegendPanel, type NamedStyle } from "@/components/map/LegendPanel";
import { journeyClient } from "../../scripts/mcp-journey-core.mjs";
import old from "./style/fixtures/labels-by-position.json";

/**
 * Labels typed in a legend stay with what they name.
 *
 * The fixture is a store of version 0.13: a layer of every map type with a
 * label at each position, and a map whose history holds labels. Each label
 * says what stood beside it there: "mine: stroke depth > 10" was typed for the
 * second class of an outline colored by depth.
 */

// The legend's width fit measures laid-out text, which the node host has none of.
vi.mock("@/components/map/legend-fit", () => ({ fitLegendWidth: () => {} }));

let dir: string;
let client: Awaited<ReturnType<typeof testClient>>;
let journey: Awaited<ReturnType<typeof journeyClient>>;
const api = async (url: string) =>
  (await dispatchAssistantTestRoute(new Request(`http://localhost:3307${url}`))).json();

beforeAll(async () => {
  await mkdir(".claude", { recursive: true });
  dir = await mkdtemp(`${process.cwd()}/.tmp-legend-labels-`);
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  closeMetadataDb();
  resetQueryInstance();
  client = await testClient(dispatchAssistantTestRoute);
  journey = await journeyClient(client, api);
});
afterAll(async () => {
  await client?.close();
  closeMetadataDb();
  resetQueryInstance();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

interface Read extends Omit<NamedStyle, "viz" | "id"> { id: string; viz: LayerViz; editRevision: string }

/** The old store's map in this one, row by row, without the app's own writes. */
async function oldMap(name: string): Promise<{ id: string; layers: () => Promise<Read[]> }> {
  const was = old.maps.find((map) => map.name === name)!;
  const map = await journey.call("create_map", { name });
  const db = metadataDb();
  const at = "2026-12-01T00:00:00.000Z";
  // Every copy of the store takes ids of its own.
  const ours = (value: unknown) => (value === null ? null : JSON.stringify(value).replaceAll(was.id, map.id).replaceAll(/[0-9a-f]{8}(?=-[0-9a-f]{4}-4)/g, (id) =>
    map.id.startsWith(id) ? id : (parseInt(id, 16) ^ parseInt(map.id.slice(0, 8), 16)).toString(16).padStart(8, "0")));
  const id = (value: string) => JSON.parse(ours(value)!) as string;
  for (const layer of old.layers.filter((l) => l.map_id === was.id)) {
    db.prepare(`INSERT INTO layers (id, map_id, name, sql, style, visible, in_legend, viz, legend_labels, ordinal, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?)`).run(id(layer.id), map.id, layer.name, layer.sql, ours(layer.style), ours(layer.viz), ours(layer.legend_labels), layer.ordinal, at, at);
  }
  if (name === "Labels in the past") {
    for (const step of old.history) {
      db.prepare(`INSERT INTO map_history (id, map_id, seq, scope, target_id, op, before, after, group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id(step.id), map.id, step.seq, step.scope, id(step.target_id), step.op, ours(step.before), ours(step.after), step.group_id, at);
    }
    db.prepare("UPDATE maps SET history_cursor = ? WHERE id = ?").run(was.history_cursor, map.id);
  }
  return { id: map.id, layers: async () => (await api(`/api/maps/${map.id}`)).layers };
}

/** The lines the legend draws for a layer: the sign's color, or "size" where
 * it shows a size or a scale, and the text beside it. */
function lines(layer: NamedStyle): string[] {
  const html = renderToStaticMarkup(createElement(LegendPanel, {
    layers: [{ ...layer, style: effectiveStyle(layer.style, layer.viz ?? { type: "points" }), visible: true, geometryType: /shapes|classes|Deleted/.test(layer.name) && !/points|arcs/.test(layer.name) ? "POLYGON" : "POINT" }],
  }));
  const text = (part: string) => part.replace(/<[^>]+>/g, "").replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&#x27;", "'");
  return [...html.matchAll(/<li[^>]*>(.*?)<\/li>|<div class="[^"]*(?:sizeRow|heatRow)[^"]*">(.*?)<\/div>/g)]
    .map(([, entry, size]) => (entry === undefined ? `size | ${text(size)}` : `${/rgba?\((\d+, \d+, \d+)/.exec(entry)?.[1]} | ${text(entry)}`));
}
const read = async (id: string): Promise<Read> => journey.call("get_layer", { id });
const update = async (id: string, fields: Record<string, unknown>) =>
  journey.call("update_layer", { id, expected_revision: (await read(id)).editRevision, ...fields });

/** What stands beside what, as it was typed in the old version. A line that
 * the map does not draw is not there: raised shapes and icons have no outline,
 * and no arc begins in a color that its classes replace. The height that the
 * color says too had no line then, so nobody could type a label for it. */
const TYPED: Record<string, string[]> = {
  "points by classes, outline by kind, both sizes": [
    "250, 220, 90 | mine: fill size ≤ 100", "240, 150, 60 | mine: fill size 100 – 200", "200, 80, 60 | mine: fill size 200 – 300", "120, 30, 50 | mine: fill size > 300",
    "200, 220, 250 | mine: stroke kind bus", "120, 160, 220 | mine: stroke kind tram", "150, 150, 150 | mine: stroke kind other",
    "size | mine: radius size", "size | mine: width depth"],
  "shapes by kind": ["250, 220, 90 | mine: fill kind park", "240, 150, 60 | mine: fill kind lake", "150, 150, 150 | mine: fill kind other"],
  "shapes on a continuous scale, width by depth": ["size | mine: width depth"],
  "raised shapes, height by another field": [
    "250, 220, 90 | mine: fill size ≤ 100", "240, 150, 60 | mine: fill size 100 – 200", "200, 80, 60 | mine: fill size > 200",
    "size | mine: height depth"],
  "raised shapes, height by the color's field": [
    "250, 220, 90 | mine: fill size ≤ 100", "240, 150, 60 | mine: fill size 100 – 200", "200, 80, 60 | mine: fill size > 200",
    "size | 0 – 100"],
  "heatmap over classed points": ["size | mine: density"],
  "clusters over classed points": ["size | mine: radius Point count"],
  "icons by kind with an outline and both sizes": [
    "250, 220, 90 | mine: fill kind bus", "240, 150, 60 | mine: fill kind tram", "150, 150, 150 | mine: fill kind other",
    "size | mine: radius size"],
  "arcs by class to one target color": [
    "200, 220, 250 | mine: stroke size ≤ 100", "120, 160, 220 | mine: stroke size 100 – 200", "30, 70, 150 | mine: stroke size > 200",
    "10, 200, 120 | mine: stroke Origin to destination destination", "size | mine: width depth"],
  "lines from one color to another": [
    "12, 16, 24 | mine: stroke Origin to destination origin", "10, 200, 120 | mine: stroke Origin to destination destination", "size | mine: width depth"],
  "arcs by kind": ["200, 220, 250 | mine: stroke kind bus", "120, 160, 220 | mine: stroke kind tram", "150, 150, 150 | mine: stroke kind other"],
};
const stored = (id: string) => (metadataDb().prepare("SELECT legend_labels AS labels FROM layers WHERE id = ?").get(id) as { labels: string | null }).labels;

describe("labels an earlier version stored by position", () => {
  it("stand beside what they were typed for, for every map type, and nothing is written", async () => {
    const map = await oldMap("Every map type");
    const layers = await map.layers();
    const before = layers.map((layer) => stored(layer.id));
    for (const layer of layers) if (TYPED[layer.name]) expect.soft(lines(layer), layer.name).toEqual(TYPED[layer.name]);
    for (const cells of ["hex bins, height by the count", "grid, height by the color's value"]) {
      const layer = layers.find((l) => l.name === cells)!;
      const typed = lines(layer);
      expect.soft(typed.filter((line) => line.startsWith("size")), cells).toEqual([cells.startsWith("hex") ? "size | mine: height count" : expect.stringMatching(/^size \| \d+ – \d+$/)]);
      expect.soft(typed.filter((line) => !line.startsWith("size")).every((line) => line.includes("mine: fill value ")), cells).toBe(true);
    }
    expect(layers.map((layer) => stored(layer.id))).toEqual(before);
    expect(before.every((labels) => labels!.startsWith("["))).toBe(true);
    // The API gives the list as it was given.
    expect(layers.map((layer) => JSON.stringify(layer.legendLabels))).toEqual(before);
  });

  it("stand there on a published map, in a copy of the map and in a copy of a layer", async () => {
    const map = await oldMap("Every map type");
    const own = Object.fromEntries((await map.layers()).map((layer) => [layer.name, lines(layer)]));
    const headers = { [EDIT_REVISION_HEADER]: (await api(`/api/maps/${map.id}`)).editRevision };
    const publishing = await dispatchAssistantTestRoute(new Request(`http://localhost:3307/api/maps/${map.id}/publish`, { method: "POST", headers }));
    const { token } = await publishing.json();
    const published = (await api(`/api/published/${token}`)).layers as Read[];
    expect(published).toHaveLength(Object.keys(own).length);
    // An outline of drawn cells and the paint below clusters stay off the page.
    for (const layer of published) expect.soft(lines(layer), layer.name).toEqual(own[layer.name]);
    const copy = await journey.call("duplicate_map", { id: map.id });
    for (const layer of (await api(`/api/maps/${copy.id}`)).layers as Read[]) expect.soft(lines(layer), layer.name).toEqual(own[layer.name]);
    const source = (await map.layers()).find((layer) => layer.name === "arcs by class to one target color")!;
    const twin = await journey.call("duplicate_layer", { id: source.id, expected_revision: source.editRevision });
    expect(lines(await read(twin.id))).toEqual(TYPED[source.name]);
  });

  it("come back with the steps an earlier version recorded", async () => {
    const map = await oldMap("Labels in the past");
    const undo = async () => journey.call("undo_change", { id: map.id, expected_revision: (await api(`/api/maps/${map.id}`)).editRevision });
    const named = async (name: string) => (await map.layers()).find((layer) => layer.name === name);
    expect(lines((await named("Fewer classes"))!).filter((line) => line.includes("mine:"))).toEqual([]);
    await undo();
    expect(lines((await named("Deleted"))!)).toEqual(TYPED["raised shapes, height by another field"]);
    await undo();
    expect(lines((await named("Deleted"))!).filter((line) => line.includes("mine:"))).toEqual([]);
    await undo();
    await undo();
    await undo();
    expect(lines((await named("Fewer classes"))!)).toEqual(TYPED["raised shapes, height by another field"]);
  });
});

describe("a label", () => {
  const SQL = `SELECT (i % 40) * 10.0 AS size, (i % 7) * 3.5 AS depth, ['bus','tram','ferry'][i % 3 + 1] AS kind, ST_Point(13 + i * 0.01, 52) AS geometry FROM range(0, 60) AS t(i)`;
  const color = (r: number) => ({ r, g: 0, b: 0, a: 1 });
  const classes = (attribute: string, breaks: number[]): FillPaint => ({ type: "quantile", attribute, palette: "custom", method: "custom", breaks, colors: [1, 2, 3, 4].slice(0, breaks.length + 1).map(color) });
  const kinds = (...values: string[]): FillPaint => ({ type: "categorical", attribute: "kind", palette: "custom", map: values.map((value, i) => ({ value, color: color(i + 1) })), other: color(9) });
  async function layerWith(fill: FillPaint, more: Partial<LayerStyle> = {}) {
    const map = await journey.call("create_map", { name: "Labels" });
    const layer = await journey.call("create_layer", { id: map.id, name: "Places", expected_revision: map.editRevision, sql: SQL });
    await update(layer.id, { style: { ...layer.style, fill, ...more } });
    const { style } = await read(layer.id);
    return { id: layer.id as string, fill: (next: FillPaint) => update(layer.id, { style: { ...style, ...more, fill: next } }), texts: async () => lines(await read(layer.id)).map((line) => line.split(" | ")[1]) };
  }

  it("follows its category when others are chosen", async () => {
    const l = await layerWith(kinds("bus", "tram"));
    await update(l.id, { legendLabels: ["Buses", "Trams", "The rest"] });
    await l.fill(kinds("tram", "ferry", "bus"));
    expect(await l.texts()).toEqual(["Trams", "ferry", "Buses", "The rest"]);
    // Read as a list, the positions are those of the legend now.
    expect((await read(l.id)).legendLabels).toEqual(["Trams", null, "Buses", "The rest"]);
  });

  it("waits while its line is gone, and stands there again when it is back", async () => {
    const l = await layerWith(classes("size", [100, 200]));
    await update(l.id, { legendLabels: ["Small", null, "Large"] });
    await l.fill(classes("size", [200]));
    expect(await l.texts()).toEqual(["≤ 200", "> 200"]);
    expect((await read(l.id)).legendLabels).toBeNull();
    await l.fill(classes("depth", [5, 10]));
    expect(await l.texts()).toEqual(["≤ 5", "5 – 10", "> 10"]);
    await l.fill(classes("size", [90, 210]));
    expect(await l.texts()).toEqual(["Small", "90 – 210", "Large"]);
  });

  it("is given and taken by what it names", async () => {
    const l = await layerWith(kinds("bus", "tram"), { pointRadiusBy: { attribute: "size", domain: [0, 100], range: [2, 9] } });
    await update(l.id, { legendLabelsByKey: { "fill:kind:=tram": "Trams", "fill:kind:other": "The rest", "radius:size": "Riders", "fill:kind:=ferry": "Ferries" } });
    expect(await l.texts()).toEqual(["bus", "Trams", "The rest", "Riders"]);
    const layer = await read(l.id);
    expect(layer.legendLabels).toEqual([null, "Trams", "The rest", "Riders"]);
    expect(layer.legendLabelsByKey).toEqual({ "fill:kind:=tram": "Trams", "fill:kind:other": "The rest", "radius:size": "Riders", "fill:kind:=ferry": "Ferries" });
    await l.fill(kinds("ferry"));
    expect((await l.texts())[0]).toBe("Ferries");
  });

  it("set by a list keeps those the list has no place for, and an empty list takes all away", async () => {
    const l = await layerWith(kinds("bus", "tram"));
    await update(l.id, { legendLabelsByKey: { "fill:kind:=ferry": "Ferries", "fill:kind:=bus": "Buses" } });
    await update(l.id, { legendLabels: [null, "Trams", null] });
    expect((await read(l.id)).legendLabelsByKey).toEqual({ "fill:kind:=ferry": "Ferries", "fill:kind:=tram": "Trams" });
    await update(l.id, { legendLabels: null });
    expect((await read(l.id)).legendLabelsByKey).toBeNull();
    expect(stored(l.id)).toBeNull();
  });

  it("changed in a layer that is sent back whole is the one that counts", async () => {
    const l = await layerWith(kinds("bus", "tram"));
    await update(l.id, { legendLabels: ["Buses", null, null] });
    const { legendLabels, legendLabelsByKey } = await read(l.id);
    await update(l.id, { legendLabels: ["Buses", "Trams", null], legendLabelsByKey });
    expect(await l.texts()).toEqual(["Buses", "Trams", "other"]);
    await update(l.id, { legendLabels, legendLabelsByKey: { "fill:kind:=bus": "Coaches" } });
    expect(await l.texts()).toEqual(["Coaches", "tram", "other"]);
  });

  it("goes back with Undo to the form it was stored in", async () => {
    const map = await oldMap("Every map type");
    const layer = (await map.layers()).find((l) => l.name === "shapes by kind")!;
    const was = stored(layer.id);
    await update(layer.id, { legendLabelsByKey: { "fill:kind:=park": "Parks" } });
    expect(lines(await read(layer.id))[0]).toBe("250, 220, 90 | Parks");
    await journey.call("undo_change", { id: map.id, expected_revision: (await read(layer.id)).editRevision });
    expect(stored(layer.id)).toBe(was);
  });

  it("is kept with all others up to what a layer holds, and refused past it with nothing taken away", async () => {
    const l = await layerWith(kinds("bus", "tram"));
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`fill:kind:=line ${i}`, `Line ${i}`]));
    await update(l.id, { legendLabelsByKey: many(400) });
    expect((await read(l.id)).legendLabelsByKey).toEqual(many(400));
    const FULL = /at most 400 labels/;
    await expect(update(l.id, { legendLabelsByKey: { ...many(400), "fill:kind:=bus": "Buses" } })).rejects.toThrow(FULL);
    await expect(update(l.id, { legendLabels: ["Buses", null, null] })).rejects.toThrow(FULL);
    expect((await read(l.id)).legendLabelsByKey).toEqual(many(400));
    // A change that types no label is no matter of how many there are.
    await l.fill(kinds("bus"));
    expect((await read(l.id)).legendLabelsByKey).toEqual(many(400));
  });

  it.each([
    [{ "fill:kind:=bus": 5 }], [["Buses"]], [{ "fill:kind:=bus": "x".repeat(121) }], [{ "": "Buses" }],
  ])("is refused where it is no short text by a key: %j", async (labels) => {
    const l = await layerWith(kinds("bus"));
    await expect(update(l.id, { legendLabelsByKey: labels })).rejects.toThrow(/invalid_request/);
  });
});
