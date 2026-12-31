import { describe, expect, it } from "vitest";
import type { GeometryCandidate } from "@/lib/geometry-evidence";
import { suggestedChoice } from "./suggestion";

const candidate = (over: Partial<GeometryCandidate>): GeometryCandidate => ({
  columns: ["payload"], format: "wkt", signal: "content", rule: "content", strength: "weak",
  sample: { rows: 20, nonNull: 20, readable: 17 }, crs: { stance: "assumed", srid: null, label: "WGS 84 assumed" },
  degreeCompatible: true, reasons: [], applied: false, sourceRetained: true, ...over,
});
const pair = (a: string, b: string, over: Partial<GeometryCandidate> = {}) => candidate({
  columns: [a, b], format: "pair", orientations: [{ lon: a, lat: b }, { lon: b, lat: a }], ...over,
});

describe("the columns proposed for a geometry", () => {
  it("are a pair whose names say that they are coordinates, whichever stands first in the table", () => {
    expect(suggestedChoice([pair("age", "share"), pair("lat", "lon", { orientations: [{ lon: "lon", lat: "lat" }] })])).toEqual({ format: "pair", columns: ["lon", "lat"] });
    expect(suggestedChoice([pair("stop_x", "stop_y")])).toEqual({ format: "pair", columns: ["stop_x", "stop_y"] });
    expect(suggestedChoice([pair("Easting", "Northing", { sample: { rows: 3, nonNull: 3, readable: 0 } })]), "metres are coordinates too").toEqual({ format: "pair", columns: ["Easting", "Northing"] });
  });
  it("are no pair of numbers that only happen to fall into the range of degrees", () => {
    expect(suggestedChoice([pair("age", "share")])).toBeNull();
    expect(suggestedChoice([pair("lon", "share")])).toBeNull();
    expect(suggestedChoice([pair("start_lon", "end_lat")])).toBeNull();
  });
  it("go by the values alone where a file without a header left the columns no names", () => {
    expect(suggestedChoice([pair("column02", "column03")])).toEqual({ format: "pair", columns: ["column02", "column03"] });
    expect(suggestedChoice([pair("column02", "share")])).toBeNull();
  });
  it("are a text whose values were read as a geometry, or could not be checked", () => {
    expect(suggestedChoice([candidate({})])).toEqual({ format: "wkt", columns: ["payload"] });
    expect(suggestedChoice([candidate({ sample: { rows: 20, nonNull: 20, readable: 0 } })])).toBeNull();
    expect(suggestedChoice([candidate({ format: "h3", columns: ["cell"], sample: { rows: 20, nonNull: 20, readable: null } })])).toEqual({ format: "h3", columns: ["cell"] });
  });
  it("are those of one format when it is asked for, and never a column that is no longer stored", () => {
    const candidates = [candidate({ columns: ["gone"], sourceRetained: false }), pair("lon", "lat"), candidate({ columns: ["shape"] })];
    expect(suggestedChoice(candidates)).toEqual({ format: "pair", columns: ["lon", "lat"] });
    expect(suggestedChoice(candidates, "wkt")).toEqual({ format: "wkt", columns: ["shape"] });
    expect(suggestedChoice(candidates, "wkb")).toBeNull();
    expect(suggestedChoice([])).toBeNull();
  });
});
