import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { layerFieldsFromBody } from "@/lib/layer-document-rules";
import { createLayer, updateLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { defaultStyle } from "@/lib/style/defaults";
import type { FillPaint, LayerStyle, SizeScale } from "@/lib/style/style";
import { testAccountScope } from "@/lib/test-support/accounts";
import { LEGEND_CHANNELS, type CellElevation, type LayerViz, type LegendAttrs } from "@/lib/viz";

/**
 * A name typed in the legend stays through every change but that of the field
 * it names, however the layer is drawn: a column, or what the app counts for a
 * cell, a cluster or a line between two places.
 */

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-typed-names-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
  resetQueryInstance();
  const file = path.join(dir, "trips.csv");
  await writeFile(file, "kind,line,riders,cars,lon,lat,to_lon,to_lat\na,x,100,1,13.4,52.5,9.9,53.5\nb,y,500,2,13.3,52.4,9.8,53.4\nc,x,900,3,13.2,52.6,9.7,53.6\n");
  await ingestFile(testAccountScope(), file, "trips.csv");
});
afterAll(async () => {
  closeMetadataDb();
  resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const ink = { r: 1, g: 2, b: 3, a: 1 };
const by = (attribute: string): FillPaint => ({ type: "categorical", attribute, palette: "vivid", map: [{ value: "a", color: ink }], other: ink });
const sized = (attribute: string): SizeScale => ({ attribute, domain: [1, 900], range: [2, 9] });
const people = { fn: "sum", attribute: "riders" } as const, count = { fn: "count" } as const;
const cells = (type: "hexbin" | "grid", aggregate: typeof people | typeof count, elevation?: CellElevation["aggregate"]): LayerViz =>
  ({ type, cellKm: 5, aggregate, ...(elevation && { elevation: { aggregate: elevation, height: 1000 } }) });
const cluster: LayerViz = { type: "cluster", radiusPx: 40, color: "fixed", showCounts: true };
const lines = (type: "arc" | "line", more: object = {}): LayerViz =>
  ({ type, origin: { kind: "lonlat", lon: "lon", lat: "lat" }, dest: { kind: "lonlat", lon: "to_lon", lat: "to_lat" }, height: 1, ...more });

interface Change { style?: Partial<LayerStyle>; viz?: LayerViz }
const POINTS: LayerViz = { type: "points" };
const points = defaultStyle("POINT", 0);

async function named(first: Change, names: LegendAttrs) {
  const map = createMap(testAccountScope(), "Trips");
  const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
  const layer = await createLayer(testAccountScope(), map.id, { name: "Trips", sql: "SELECT * FROM trips" }, revision());
  let style: LayerStyle = { ...points, ...first.style };
  await updateLayer(testAccountScope(), layer.id, { style, viz: first.viz ?? POINTS }, revision());
  await updateLayer(testAccountScope(), layer.id, { legendAttrs: names }, revision());
  return {
    rename: async () => (await updateLayer(testAccountScope(), layer.id, { name: "Rides" }, revision())).legendAttrs,
    change: async (change: Change) => {
      if (change.style) style = { ...style, ...change.style };
      return (await updateLayer(testAccountScope(), layer.id, { ...(change.style && { style }), ...(change.viz && { viz: change.viz }) }, revision())).legendAttrs;
    },
  };
}

describe("a name typed in the legend", () => {
  it.each<[string, Change, LegendAttrs, Change, Change]>([
    // how it is drawn, the name, something else that changes, the field that changes
    ["points by color", { style: { fill: by("kind") } }, { fill: "Sort" }, { style: { pointRadiusBy: sized("cars") } }, { style: { fill: by("line") } }],
    ["points by outline", { style: { strokeBy: by("kind") } }, { stroke: "Sort" }, { style: { fill: by("line") } }, { style: { strokeBy: by("line") } }],
    ["points by size", { style: { pointRadiusBy: sized("riders") } }, { radius: "People" }, { style: { fill: by("kind") } }, { style: { pointRadiusBy: sized("cars") } }],
    ["icons by color", { viz: { type: "icon", glyph: "marker" }, style: { fill: by("kind") } }, { fill: "Sort" }, { style: { pointRadius: 9 } }, { style: { fill: by("line") } }],
    ["hexagons that count", { viz: cells("hexbin", count) }, { fill: "Trips" }, { viz: { ...cells("hexbin", count), cellKm: 9 } as LayerViz }, { viz: cells("hexbin", people) }],
    ["a grid that sums", { viz: cells("grid", people) }, { fill: "People" }, { viz: cells("grid", people, count) }, { viz: cells("grid", count) }],
    ["the height of hexagons", { viz: cells("hexbin", count, people) }, { height: "People" }, { viz: cells("grid", count, people) }, { viz: cells("hexbin", people, count) }],
    ["a height that the color says too for a while", { viz: cells("grid", count, people) }, { height: "People" }, { viz: cells("grid", people, people) }, { viz: cells("grid", people) }],
    ["clusters by size", { viz: cluster }, { radius: "Trips" }, { viz: { ...cluster, radiusPx: 80 } as LayerViz }, { viz: POINTS, style: { pointRadiusBy: sized("riders") } }],
    ["arcs from one end to the other", { viz: lines("arc", { targetColor: ink }) }, { stroke: "Way" }, { viz: lines("line", { targetColor: { ...ink, r: 200 } }) }, { viz: lines("arc") }],
    ["lines by color", { viz: lines("line"), style: { strokeBy: by("kind") } }, { stroke: "Sort" }, { viz: lines("arc") }, { style: { strokeBy: by("line") } }],
    ["lines by width", { viz: lines("line"), style: { strokeWidthBy: sized("riders") } }, { width: "People" }, { style: { strokeBy: by("kind") } }, { style: { strokeWidthBy: sized("cars") } }],
    ["one that is hidden", { viz: cluster }, { radius: null }, { style: { fillOpacity: 0.3 } }, { viz: POINTS }],
  ])("%s: stays through other changes, and goes with its field", async (_case, drawn, names, other, field) => {
    const layer = await named(drawn, names);
    expect(await layer.rename(), "a new name for the layer").toEqual(names);
    expect(await layer.change({ style: { opacity: 0.5 } }), "another opacity").toEqual(names);
    expect(await layer.change(other), "something else").toEqual(names);
    expect(await layer.change(field), "its field").toBeNull();
  });

  it("goes when a column turns into a count, though both are called value", async () => {
    const map = createMap(testAccountScope(), "Trips");
    const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
    const layer = await createLayer(testAccountScope(), map.id, { name: "Trips", sql: "SELECT *, riders AS value FROM trips" }, revision());
    await updateLayer(testAccountScope(), layer.id, { style: { ...points, fill: by("value") }, legendAttrs: { fill: "People" } }, revision());
    expect((await updateLayer(testAccountScope(), layer.id, { viz: cells("hexbin", count) }, revision())).legendAttrs).toBeNull();
  });

  it("waits for its column while the layer is drawn as clusters, which do not show it", async () => {
    const layer = await named({ style: { fill: by("kind"), pointRadiusBy: sized("riders") } }, { fill: "Sort", radius: "People" });
    // The size is the cluster's now.
    expect(await layer.change({ viz: cluster })).toEqual({ fill: "Sort" });
    expect(await layer.change({ viz: POINTS })).toEqual({ fill: "Sort" });
  });

  it("is refused with every place it can stand when it is typed for another", () => {
    expect(() => layerFieldsFromBody({ legendAttrs: { depth: "Deep" } })).toThrow(LEGEND_CHANNELS.join(", "));
  });
});

describe("a text for the legend that is too long", () => {
  const most = "n".repeat(120), over = `${most}n`;
  it.each([
    ["legendTitle", (text: string) => text, "The legend title can have at most 120 characters."],
    ["legendLabels", (text: string) => [null, text], "A legend label can have at most 120 characters."],
    ["legendLabelsByKey", (text: string) => ({ "fill:kind:=a": text }), "A legend label can have at most 120 characters."],
    ["legendAttrs", (text: string) => ({ fill: text }), "A variable name in the legend can have at most 120 characters."],
  ] as [string, (text: string) => unknown, string][])("is refused in %s by how long it may be", (field, holding, message) => {
    expect(layerFieldsFromBody({ [field]: holding(most) })).toMatchObject({ [field]: holding(most) });
    expect(() => layerFieldsFromBody({ [field]: holding(over) })).toThrow(expect.objectContaining({ code: "invalid_request", message }));
  });

  it("is told from what is no text at all, which is refused as before", () => {
    expect(() => layerFieldsFromBody({ legendTitle: 7 })).toThrow("legendTitle must be a text, or null for the layer name.");
    expect(() => layerFieldsFromBody({ legendLabelsByKey: { "fill:kind:=a": 7, "fill:kind:=b": over } })).toThrow(/^legendLabelsByKey must map /);
    expect(() => layerFieldsFromBody({ legendAttrs: { colour: "Riders" } })).toThrow(/^legendAttrs must map /);
  });
});
