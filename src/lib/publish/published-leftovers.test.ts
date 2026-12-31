import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import type { UpdateLayerFields } from "@/lib/layer-admission";
import { createLayer, updateLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { defaultStyle } from "@/lib/style/defaults";
import type { FillPaint, LayerStyle, RgbaColor } from "@/lib/style/style";
import { testAccountScope } from "@/lib/test-support/accounts";
import { defaultViz, type LayerViz, type LegendAttrs } from "@/lib/viz";
import { getPublishedView, publishMap, resetPublishCache } from "./publish-service";

/**
 * A layer keeps the settings of every map type and the words typed for each,
 * for when they are back. None of what the published map does not draw leaves
 * with it: the answer of a layer that was once drawn, colored, sized and named
 * in every way is, whole, the answer of one that never was.
 */

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  vi.stubEnv("DEZFIL_DATA_DIR", path.join(dir, "data"));
  closeMetadataDb();
  resetQueryInstance();
  resetPublishCache();
});
afterAll(async () => {
  closeMetadataDb();
  resetQueryInstance();
  resetPublishCache();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const columns = `i AS n, ['secret tag ' || i] AS secret_tags, 'secret line ' || i AS secret_line, i * 10 AS secret_size, i * 5 AS secret_width,
  i * 7 AS secret_floors, INTERVAL (i) MINUTE AS secret_wait, i AS secret_rank, 13 + i AS secret_lon, 52 + i AS secret_lat, 14 + i AS secret_lon_to, 53 + i AS secret_lat_to`;
const POINTS = `SELECT ${columns}, ST_Point(13 + i, 52 + i) AS geometry FROM range(1, 4) AS t(i)`;
const SHAPES = `SELECT ${columns}, ST_Buffer(ST_Point(13 + i, 52 + i), 0.2) AS geometry FROM range(1, 4) AS t(i)`;

const RED: RgbaColor = { r: 200, g: 20, b: 20, a: 1 }, BLUE: RgbaColor = { r: 20, g: 20, b: 200, a: 1 };
const kinds = (attribute: string, value: string): FillPaint => ({ type: "categorical", attribute, palette: "tab10", map: [{ value, color: RED }], other: BLUE });
const scale = (attribute: string) => ({ attribute, domain: [0, 30] as [number, number], range: [2, 20] as [number, number] });

/** Every part of the marks that can follow a column, with the words typed for it. */
const PARTS = {
  fill: { style: { fill: kinds("secret_tags", "[secret tag 1]") }, name: "Secret tag name", labels: { "fill:secret_tags:=[secret tag 1]": "Secret tag label", "fill:secret_tags:other": "Secret rest" } },
  stroke: { style: { strokeBy: kinds("secret_line", "secret line 1") }, name: "Secret line name", labels: { "stroke:secret_line:=secret line 1": "Secret line label" } },
  radius: { style: { pointRadiusBy: scale("secret_size") }, name: "Secret size name", labels: { "radius:secret_size": "Secret size label" } },
  width: { style: { strokeWidthBy: scale("secret_width") }, name: "Secret width name", labels: { "width:secret_width": "Secret width label" } },
  height: { style: { heightBy: scale("secret_floors") }, name: "Secret floors name", labels: { "height:secret_floors": "Secret floors label" } },
  text: { style: { label: { attribute: "secret_wait", priorityField: "secret_rank", size: 12, color: RED, haloWidth: 1, haloColor: BLUE } }, name: undefined, labels: {} },
} satisfies Record<string, { style: Partial<LayerStyle>; name: string | undefined; labels: Record<string, string> }>;
type Part = keyof typeof PARTS;
const EVERY = Object.keys(PARTS) as Part[];
const plain: LayerStyle = { ...defaultStyle("POINT"), fill: { type: "constant", color: RED }, strokeWidth: 2, strokeOpacity: 1, fillOpacity: 1 };

const look = (parts: Part[]): LayerStyle => Object.assign({}, plain, ...parts.map((part) => PARTS[part].style));
/** The words typed for some parts, and those of what the app counts itself. */
const words = (parts: Part[]): Pick<UpdateLayerFields, "legendAttrs" | "legendLabelsByKey"> => ({
  legendAttrs: Object.fromEntries(parts.flatMap((part) => (PARTS[part].name ? [[part, PARTS[part].name]] : []))) as LegendAttrs,
  legendLabelsByKey: Object.assign({}, ...parts.map((part) => PARTS[part].labels)),
});

/** The published answer of a map with this one layer, but for its ids. */
async function published(sql: string, ...writes: UpdateLayerFields[]): Promise<unknown> {
  const scope = testAccountScope(), map = createMap(scope, "m");
  const seen = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
  const layer = await createLayer(scope, map.id, { name: "l", sql }, seen());
  // The columns are the author's own: none is published by choice.
  for (const fields of [{ tooltip: [], popup: [], publishedFields: [] }, ...writes]) await updateLayer(scope, layer.id, fields, seen());
  const { token } = publishMap(scope, map.id, {}, seen());
  const view = await getPublishedView(token, Date.now());
  expect(view?.layers[0].render.ok, JSON.stringify(view?.layers[0].render.error)).toBe(true);
  return JSON.parse(JSON.stringify(view).replaceAll(layer.id, "layer").replaceAll(token, "token").replaceAll(map.id, "map"));
}

const OD = { origin: { kind: "lonlat", lon: "secret_lon", lat: "secret_lat" }, dest: { kind: "lonlat", lon: "secret_lon_to", lat: "secret_lat_to" } } as const;
const COUNT = { fn: "count" } as const;
/** What each type draws of the parts, as one sees it on a map. */
const DRAWN: [string, LayerViz, Part[]][] = [
  ["a heatmap", defaultViz("heatmap"), []],
  ["clusters in one color", { type: "cluster", radiusPx: 40, color: "fixed", showCounts: true }, []],
  ["clusters by their count", { type: "cluster", radiusPx: 40, color: COUNT, showCounts: true }, []],
  ["icons", defaultViz("icon"), ["fill", "radius", "text"]],
  ["arcs", { ...defaultViz("arc"), ...OD } as LayerViz, ["stroke", "width", "text"]],
  ["lines from place to place", { ...defaultViz("line"), ...OD } as LayerViz, ["stroke", "width", "text"]],
];

describe("the published answer of a layer that was drawn otherwise before", () => {
  it.each(DRAWN)("says nothing of what %s leave out", async (_what, viz, drawn) => {
    const now = await published(POINTS, { viz, style: look(drawn), ...words(drawn) });
    // The size of a cluster is its count, and a name typed for it is shown.
    const typed = viz.type === "cluster" ? EVERY.filter((part) => part !== "radius") : EVERY;
    expect(await published(POINTS, { viz, style: look(EVERY), ...words(typed) })).toEqual(now);
    // What is drawn is there, so that the two are not alike for being empty.
    for (const part of EVERY) {
      const { name } = PARTS[part];
      if (name) expect(JSON.stringify(now).includes(name), part).toBe(drawn.includes(part));
    }
  });

  it.each(DRAWN)("says nothing of it either where points were changed to %s", async (_what, viz, drawn) => {
    const now = await published(POINTS, { style: look(drawn), ...words(drawn) }, { viz });
    expect(await published(POINTS, { style: look(EVERY), ...words(EVERY) }, { viz })).toEqual(now);
  });

  it.each(["hexbin", "grid"] as const)("says nothing of the points of a %s", async (type) => {
    const viz = { type, cellKm: 50, aggregate: COUNT } as LayerViz;
    // The colors of cells follow their count, which has a name of its own.
    const answer = await published(POINTS, { style: look(EVERY) }, { viz }, words(EVERY.filter((part) => part !== "fill")));
    expect(JSON.stringify(answer).toLowerCase()).not.toContain("secret");
  });

  it("says nothing of the outline of raised shapes, nor of a size that shapes have none of", async () => {
    const style = look(EVERY), viz = defaultViz("points");
    const now = await published(SHAPES, { viz, style, ...words(["fill", "height"]) });
    expect(await published(SHAPES, { viz, style, ...words(EVERY) })).toEqual(now);
    expect(JSON.stringify(now)).toContain("Secret floors name");
  });

  it("says nothing of the words of a layer that the legend leaves out", async () => {
    const layer = { viz: defaultViz("points"), style: look(["fill"]), inLegend: false };
    expect(await published(POINTS, { ...layer, ...words(EVERY) })).toEqual(await published(POINTS, { ...layer, legendAttrs: null, legendLabelsByKey: null }));
  });
});
