import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { testClient } from "@/lib/mcp/test-client";
import type { CategoricalFill, ContinuousFill, LayerStyle, QuantileFill } from "@/lib/style/style";
import { journeyClient } from "../../scripts/mcp-journey-core.mjs";

/**
 * Which values a categorical color lists, and in what order: the most
 * frequent first, and values that occur equally often by their names, or by
 * size where they are numbers. Another palette, or the same one reversed,
 * colors that list anew and never chooses again, so no value moves into or
 * out of "other", whatever the data has become since. Every expected list is
 * written out here. Seeded defect: values ordered by their count alone, which
 * the engine then returns in any order.
 */

let dir: string;
let client: Awaited<ReturnType<typeof testClient>>;
let journey: Awaited<ReturnType<typeof journeyClient>>;
const api = async (url: string) =>
  (await dispatchAssistantTestRoute(new Request(`http://localhost:3308${url}`))).json();

beforeAll(async () => {
  await mkdir(".claude", { recursive: true });
  dir = await mkdtemp(`${process.cwd()}/.tmp-category-colors-`);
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

/** Twelve districts, a number each, three rows of every one: all twelve
 * values occur equally often, in both columns. */
const SQL = `SELECT name, n, d, ST_Point(13 + i * 0.01, 52) AS geometry
  FROM (VALUES
    ('Spandau', 100, DATE '2025-10-01'), ('Mitte', 2, DATE '2025-02-01'), ('Pankow', 10, DATE '2025-03-01'),
    ('Ödland', 1, DATE '2025-01-01'), ('Zehlendorf', 11, DATE '2025-04-01'), ('Neukölln', 3, DATE '2025-05-01'),
    ('adlershof', 20, DATE '2025-06-01'), ('Marzahn', 4, DATE '2025-07-01'), ('Köpenick', 30, DATE '2025-08-01'),
    ('Kreuzberg', 5, DATE '2025-09-01'), ('Lichtenberg', 9, DATE '2025-11-01'), ('Reinickendorf', -7, DATE '2025-12-01')
  ) AS districts(name, n, d), range(0, 3) AS t(i)`;

const NAMES = ["adlershof", "Köpenick", "Kreuzberg", "Lichtenberg", "Marzahn", "Mitte", "Neukölln", "Ödland", "Pankow", "Reinickendorf"];
const NUMBERS = ["-7", "1", "2", "3", "4", "5", "9", "10", "11", "20"];

interface Stored { id: string; editRevision: string; style: LayerStyle }
async function layer(sql = SQL): Promise<Stored> {
  const map = await journey.call("create_map", { name: "Districts" });
  return journey.call("create_layer", { id: map.id, name: "Districts", expected_revision: map.editRevision, sql });
}
const compute = (l: { id: string }, attribute: string, method: string, more: Record<string, unknown> = {}) =>
  journey.call("compute_fill", { id: l.id, attribute, method, ...more });
const recolor = (l: { id: string }, paint: unknown, more: Record<string, unknown> = {}, refusal?: string) =>
  journey.call("recolor_fill", { id: l.id, paint, ...more }, refusal);
const values = (paint: CategoricalFill) => paint.map.map((entry) => entry.value);
const hex = ({ r, g, b }: { r: number; g: number; b: number }) =>
  `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
const colors = (paint: CategoricalFill) => paint.map.map((entry) => hex(entry.color));

/** The first ten of Tab10 and of Dark2, as their makers publish them. */
const TAB10 = ["#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd", "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22", "#17becf"];
const DARK2 = ["#1b9e77", "#d95f02", "#7570b3", "#e7298a", "#66a61e", "#e6ab02", "#a6761d", "#666666"];

describe("the values a categorical color lists", () => {
  it("are the ten first by name where twelve occur equally often, and the last two are other", async () => {
    const paint = await compute(await layer(), "name", "categorical");
    expect(values(paint)).toEqual(NAMES);
    // Spandau and Zehlendorf are the two that no entry names.
  });

  it("are the ten smallest where twelve numbers occur equally often, by size and not by their digits", async () => {
    expect(values(await compute(await layer(), "n", "categorical"))).toEqual(NUMBERS);
  });

  it("are the ten earliest where the values are dates", async () => {
    expect(values(await compute(await layer(), "d", "categorical"))).toEqual(
      ["2025-01-01", "2025-02-01", "2025-03-01", "2025-04-01", "2025-05-01", "2025-06-01", "2025-07-01", "2025-08-01", "2025-09-01", "2025-10-01"]);
  });

  it("still begin with the most frequent", async () => {
    const paint = await compute(await layer(`${SQL} UNION ALL SELECT 'Zehlendorf', 11, NULL, ST_Point(13, 52)`), "name", "categorical");
    expect(values(paint)).toEqual(["Zehlendorf", ...NAMES.slice(0, 9)]);
  });
});

describe("coloring a paint anew", () => {
  it("keeps the values and their order through every palette and back, as text and as numbers", async () => {
    const l = await layer();
    for (const [attribute, expected] of [["name", NAMES], ["n", NUMBERS]] as const) {
      const first: CategoricalFill = await compute(l, attribute, "categorical", { palette: "tab10" });
      expect(colors(first)).toEqual(TAB10);
      let paint = first;
      for (const palette of ["dark2", "bold", "paired", "set3", "uber_viz_qualitative"]) {
        paint = await recolor(l, paint, { palette });
        expect(values(paint), `${attribute} in ${palette}`).toEqual(expected);
        expect(paint.palette).toBe(palette);
        if (palette === "dark2") expect(colors(paint)).toEqual([...DARK2, ...DARK2.slice(0, 2)]);
      }
      expect(await recolor(l, paint, { palette: "tab10" })).toEqual(first);
    }
  });

  it("keeps the list when the rows have changed since", async () => {
    const l = await layer();
    const paint: CategoricalFill = await compute(l, "name", "categorical");
    const current: Stored = await journey.call("get_layer", { id: l.id });
    await journey.call("update_layer", { id: l.id, expected_revision: current.editRevision,
      filters: [{ field: "name", kind: "values", values: ["Spandau", "Zehlendorf"] }] });
    expect(values(await compute(l, "name", "categorical"))).toEqual(["Spandau", "Zehlendorf"]);
    expect(values(await recolor(l, paint, { palette: "tab10" }))).toEqual(NAMES);
  });

  it("turns the palette around, and back", async () => {
    const l = await layer();
    const paint: CategoricalFill = await compute(l, "name", "categorical", { palette: "tab10" });
    const turned: CategoricalFill = await recolor(l, paint, { reversed: true });
    expect(turned.reversed).toBe(true);
    expect(colors(turned)).toEqual([...TAB10].reverse());
    expect(values(turned)).toEqual(NAMES);
    expect(await recolor(l, turned, { reversed: false })).toEqual(paint);
  });

  it("gives colors picked by hand the palette's again, what falls into other included", async () => {
    const l = await layer();
    const paint: CategoricalFill = await compute(l, "name", "categorical", { palette: "tab10" });
    const red = { r: 255, g: 0, b: 0, a: 1 };
    const byHand: CategoricalFill = { ...paint, palette: "custom", other: red, map: paint.map.map((entry, i) => (i === 2 ? { ...entry, color: red } : entry)) };
    expect(await recolor(l, byHand, { palette: "tab10" })).toEqual(paint);
    // No palette is named, so the picked colors change places.
    expect(colors(await recolor(l, byHand, { reversed: true }))).toEqual(colors(byHand).reverse());
  });

  it("keeps the boundaries of a classed paint and the range of a continuous one", async () => {
    const l = await layer();
    const classed: QuantileFill = await compute(l, "n", "quantile", { classes: 4 });
    const own: QuantileFill = { ...classed, method: "custom", baseMethod: "quantile", breaks: [1.5, 6, 25] };
    const anew: QuantileFill = await recolor(l, own, { palette: "viridis" });
    expect(anew).toEqual({ ...own, palette: "viridis", colors: anew.colors });
    expect(anew.colors).toEqual((await compute(l, "n", "quantile", { classes: 4, palette: "viridis" })).colors);

    const continuous: ContinuousFill = { ...await compute(l, "n", "continuous"), clamp: [1, 50] };
    const ramp: ContinuousFill = await recolor(l, continuous, { palette: "viridis" });
    expect(ramp).toMatchObject({ domain: continuous.domain, clamp: [1, 50], palette: "viridis" });
    expect(ramp.stops).toEqual((await compute(l, "n", "continuous", { palette: "viridis" })).stops);
    // A middle belongs to a palette that parts in two, and goes with it.
    const parted: ContinuousFill = { ...await compute(l, "n", "continuous", { palette: "rdbu" }), center: 9 };
    expect((await recolor(l, parted, { palette: "berlin" })).center).toBe(9);
    expect(await recolor(l, parted, { palette: "viridis" })).not.toHaveProperty("center");
    // One that parts in two has a middle to set: between the ends where the
    // paint had none, which draws the palette as it is.
    expect(await recolor(l, continuous, { palette: "rdbu" })).toMatchObject({ clamp: [1, 50], center: 25.5 });
    expect(await recolor(l, { ...continuous, clamp: [1, 100], domain: [1, 200], log: true }, { palette: "rdbu" })).toMatchObject({ log: true, center: 10 });
  });

  it("colors classes in a palette somebody saved, and keeps its colors once it is deleted", async () => {
    const l = await layer();
    const saved = await journey.call("create_palette", { label: "Two ends", stops: [{ color: "#000000", position: 0 }, { color: "#ffffff", position: 1 }] });
    const classed: QuantileFill = await compute(l, "n", "quantile", { classes: 3 });
    const own: QuantileFill = await recolor(l, classed, { palette: saved.name });
    expect(own.colors.map(hex)).toEqual(["#000000", "#808080", "#ffffff"]);
    await journey.call("delete_palette", { name: saved.name });
    expect((await recolor(l, own, { reversed: true })).colors.map(hex)).toEqual(["#ffffff", "#808080", "#000000"]);
  });

  it("refuses what it cannot color, and says why", async () => {
    const l = await layer();
    const paint = await compute(l, "name", "categorical");
    await recolor(l, paint, { palette: "viridis" }, "invalid_request");
    await recolor(l, { type: "constant", color: { r: 1, g: 2, b: 3, a: 1 } }, { palette: "tab10" }, "invalid_request");
    await recolor(l, { type: "categorical" }, { palette: "tab10" }, "invalid_request");
    await recolor({ id: "nobody" }, paint, { palette: "tab10" }, "not_found");
  });
});
