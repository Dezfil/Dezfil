import { describe, expect, it } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { asTextLines, originLine, originState, toolName } from "./table-origin";

const from = (source: string, sourceParams: Record<string, unknown> | null = null, sourceFilename: string | null = null) =>
  ({ source, sourceParams, sourceFilename }) as Parameters<typeof originLine>[0];
const input = (name: string, over = {}) => ({ id: name, name, currentName: name, missing: false, ...over });
const JOIN = { operation: "join_by_key", inputs: [{ id: "a", name: "district_population" }, { id: "b", name: "wf_district_collisions" }] };

describe("where a table comes from", () => {
  it.each<[string, ReturnType<typeof from>, Parameters<typeof originLine>[1], string]>([
    ["an upload", from("upload", null, "stations.csv"), {}, "Uploaded as stations.csv"],
    ["a link", from("url", { url: "https://example.test/a.geojson" }), {}, "Imported from https://example.test/a.geojson"],
    ["Overture", from("overture", { theme: "places", release: "2026-12-16.0" }), {}, "Overture places · release 2026-12-16.0"],
    ["OpenStreetMap by its tags", from("osm", { selectors: ["amenity=restaurant", "shop"] }), {}, "OpenStreetMap: amenity=restaurant, shop"],
    ["OpenStreetMap by one's own query", from("osm", { ql: "node(1);out;" }), {}, "OpenStreetMap, with your own query"],
    ["the same, somebody else's", from("osm", { ql: "node(1);out;" }), { own: false }, "OpenStreetMap, with a custom query"],
    ["one's own database copy", from("postgis", { schema: "public", table: "parcels", connectionId: "c", connectionName: "City geodata" }), {}, 'Copied from public.parcels in "City geodata"'],
    // What the API tells anybody else of it is nothing.
    ["somebody else's database copy", from("postgis"), { own: false }, "Copied from a PostGIS database"],
    ["a sketch", from("sketch", { mapName: "Wells" }), {}, 'Drawn on "Wells"'],
    ["a sketch on a map one cannot open", from("sketch"), { own: false }, "Drawn on a map"],
    ["a template's", from("template", { template: "harbour-stations", version: 2 }), {}, "Copied from the template harbour-stations, version 2"],
    ["a result", from("operation", JOIN), { tools: OPERATIONS, inputs: [input("district_population"), input("wf_district_collisions")] }, "Made by Join by key from district_population, wf_district_collisions"],
    ["a result, an input renamed since", from("operation", JOIN), { inputs: [input("district_population", { currentName: "population" })] }, "Made by Join by key from population"],
    ["a result, one input the reader cannot open", from("operation", JOIN), { inputs: [input("district_population", { missing: true }), input("wf_district_collisions")] }, "Made by Join by key from wf_district_collisions"],
    ["a result, no input the reader can open", from("operation", JOIN), { own: false, inputs: [] }, "Made by Join by key"],
    ["a result in a list, by its record", from("operation", JOIN), {}, "Made by Join by key from district_population, wf_district_collisions"],
  ])("%s", (_, table, options, line) => {
    expect(originLine(table, options)).toBe(line);
  });

  it("calls a tool what Tools calls it, and by its id's words until the names are read", () => {
    expect(toolName("hotspot", OPERATIONS)).toBe("Hotspot analysis (Getis-Ord Gi*)");
    expect(toolName("cluster_by_distance")).toBe("Cluster by distance");
    expect(toolName("")).toBe("a tool");
  });
});

describe("how a table stands to its origin", () => {
  const table = { id: "t", source: "operation", sourceParams: JOIN } as unknown as Parameters<typeof originState>[0];
  const kept = (step: Record<string, unknown> = {}) => [{
    id: "r", name: "Flow",
    steps: [{ id: "s", ordinal: 0, operation: "join_by_key", output: { id: "t", name: "t" }, condition: "current", causes: [], missingInputs: [], latestAttempt: null, ...step }],
  }] as unknown as RecipeSummary[];
  const rerun = { recipeId: "r", stepId: "s" };
  const stale = { condition: "stale", causes: [{ reason: "input_changed", tableName: "district_population" }, { reason: "upstream_stale", tableName: "wf" }] };
  const failed = { latestAttempt: { id: "j", state: "failed", error: { code: "sql_error", message: "No such column." } } };
  const broken = { condition: "broken", missingInputs: [{ tableName: "district_population" }] };

  it.each<[string, Partial<Parameters<typeof originState>[1]>, [string, string, boolean] | null]>([
    ["up to date", { recipes: kept() }, ["current", "Up to date", true]],
    ["out of date", { recipes: kept(stale) }, ["stale", "Out of date: district_population changed, wf is out of date", true]],
    ["the last run failed", { recipes: kept(failed) }, ["failed", "The last run failed: No such column.", true]],
    ["running", { recipes: kept({ latestAttempt: { id: "j", state: "running" } }) }, ["running", "Running…", false]],
    ["waiting to run", { recipes: kept({ latestAttempt: { id: "j", state: "queued" } }) }, ["running", "Running…", false]],
    ["run from this page", { recipes: kept(stale), running: true }, ["running", "Running…", false]],
    ["refused from this page", { recipes: kept(stale), failure: { message: "It was not re-run: Busy.", detail: null } }, ["failed", "It was not re-run: Busy.", true]],
    ["an input is gone", { recipes: kept(broken) }, ["broken", "It can’t be re-run: “district_population” is not available.", false]],
    ["two inputs are gone", { recipes: kept({ ...broken, missingInputs: [{ tableName: "a" }, { tableName: "b" }] }) }, ["broken", "It can’t be re-run: “a”, “b” are not available.", false]],
    ["an input is gone, unnamed", { recipes: kept({ condition: "broken" }) }, ["broken", "It can’t be re-run: an input is not available.", false]],
    ["nothing keeps it", { recipes: [] }, ["unkept", "This table can’t be refreshed. To update it, run Join by key again under a new name.", false]],
    ["the workflows are not read", { recipes: null }, null],
    ["somebody else's, up to date", { own: false, recipes: kept() }, ["current", "Up to date", false]],
    ["somebody else's, out of date", { own: false, recipes: kept(stale) }, ["stale", "Out of date: district_population changed, wf is out of date", false]],
    // The input may be there for its owner: nothing is claimed, and none is named.
    ["somebody else's, an input one cannot open", { own: false, recipes: kept(broken) }, null],
    ["somebody else's, its workflow out of reach", { own: false, recipes: [] }, null],
  ])("%s", (_, options, expected) => {
    const state = originState(table, { own: true, recipes: null, ...options });
    expect(state && [state.kind, state.text, state.rerun !== null]).toEqual(expected);
    if (state?.rerun) expect(state.rerun).toEqual(rerun);
  });

  it("says of an import of several tables that they are refreshed together, to its owner", () => {
    const osm = { id: "t", source: "osm", sourceParams: {}, refreshedWith: 2 } as unknown as Parameters<typeof originState>[0];
    const said = (of: typeof osm, own = true) => originState(of, { own, recipes: [] })?.text ?? null;
    expect(said(osm)).toBe("Refreshed together with the other tables of this import.");
    expect(said({ ...osm, refreshedWith: 1 })).toBe("Refreshed together with the other table of this import.");
    expect(said({ ...osm, refreshedWith: undefined })).toBeNull();
    expect(said(osm, false)).toBeNull();
  });

  it("says nothing more of an upload", () => {
    expect(originState({ id: "u", source: "upload", sourceParams: null }, { own: true, recipes: [] })).toBeNull();
  });
});

describe("columns that a refresh brought as text", () => {
  const read = (asText: { column: string; value: string | null; dates?: true }[]) =>
    ({ sourceParams: { url: "https://example.test/a.csv", csvColumns: { commaNumbers: [], texts: [], asText } } });
  it("are named with the value that made them so, and with what helps, for the owner", () => {
    expect(asTextLines(read([{ column: "wert", value: "k. A." }]), true)).toEqual([
      "The column “wert” came as text this time, because “k. A.” is not a number like the others. Correct the file at its link, then refresh again."]);
    expect(asTextLines(read([{ column: "wert", value: null }]), false)).toEqual([
      "The column “wert” came as text this time, because its commas can stand before decimals or before thousands."]);
  });
  it("say of dates what is no date, or that no number is the day for sure", () => {
    expect(asTextLines(read([{ column: "tag", value: "k. A.", dates: true }, { column: "ende", value: null, dates: true }]), true)).toEqual([
      "The column “tag” came as text this time, because “k. A.” is not a date like the others.",
      "The column “ende” came as text this time, because nothing in it says which number of its dates is the day. Correct the file at its link, then refresh again."]);
  });
  it("are counted from the fourth on", () => {
    const lines = asTextLines(read(["a", "b", "c", "d", "e"].map((column) => ({ column, value: "x" }))), false);
    expect([lines.length, lines.at(-1)]).toEqual([4, "2 more columns came as text too."]);
  });
  it("are none on any other table", () => {
    expect([null, { url: "x" }, { csvColumns: "y" }].map((sourceParams) => asTextLines({ sourceParams }, true))).toEqual([[], [], []]);
  });
});
