import { describe, expect, it } from "vitest";
import type { GeometryCandidate } from "@/lib/geometry-evidence";
import { awaitsProjection, columnTags, countSentence, mapNotice, markedRows, pairHint, panelNotice, readout } from "./derivations";
import { sampleCollection } from "./ChoicePreviewMap";
import type { GeometryPreview, PanelChoice } from "./types";

type Status = GeometryPreview["sample"]["rows"][number]["status"];
function answer(statuses: Status[], over: Partial<GeometryPreview> = {}): GeometryPreview {
  return {
    tableId: "t", revision: "r1", choice: { format: "wkt", columns: ["geom_wkt"] }, canApply: true, issues: [], rowCount: 212,
    unreadableCount: 30, geometryType: "POINT", extent: [8, 50, 9, 51], degreeCompatible: true, projectionSuggestion: null, unreadableReason: null,
    sample: { rows: statuses.map((status, index) => ({ index, values: {}, status })),
      features: { type: "FeatureCollection", features: statuses.map((s, id) => ({ type: "Feature", id, geometry: s === "readable" ? { type: "Point", coordinates: [8.5, 50.5] } : null, properties: {} })) } },
    ...over,
  };
}
const pair: PanelChoice = { format: "pair", columns: ["column07", "column06"], projection: { kind: "implicit", code: null, text: "" } };
const candidate = (columns: string[], orientations?: { lon: string; lat: string }[]): GeometryCandidate => ({
  columns, format: "pair", signal: "content", rule: "content", strength: "weak", sample: { rows: 20, nonNull: 20, readable: 20 },
  crs: { stance: "assumed", srid: null, label: "WGS 84 assumed" }, degreeCompatible: true, reasons: [], applied: false, sourceRetained: true,
  ...(orientations ? { orientations } : {}),
});

describe("what the panel derives from the API's sample", () => {
  it("the count sentence counts the sample's readable rows and its unreadable rows exactly; missing rows are neither", () => {
    const three = answer(["readable", "readable", "unreadable", "missing", "readable"]);
    expect(countSentence(three)).toEqual({ readable: 3, total: 5, unreadable: 1, kind: "points" });
    expect(countSentence(answer(["readable", "readable"], { geometryType: "LINESTRING" }))?.kind).toBe("lines");
    expect(countSentence(answer(["readable"], { geometryType: "POLYGON" }))?.kind).toBe("polygons");
    expect(countSentence(answer(["readable"], { geometryType: "POINT+POLYGON" }))?.kind).toBe("mixed geometry");
    expect(countSentence(answer(["readable"], { geometryType: "MULTIPOINT" }))?.kind).toBe("points");
    expect(countSentence(null)).toBeNull();
  });
  it("no readable row counts zero and the map says so; the not-degrees issue is the drawn notice on both", () => {
    const none = answer(["unreadable", "missing"], { geometryType: null });
    expect(countSentence(none)).toEqual({ readable: 0, total: 2, unreadable: 1, kind: "geometry" });
    expect(mapNotice(none)).toBe("No sampled row can be read this way.");
    expect(panelNotice(none)).toBeNull();
    const berlin = answer(["projection-required", "projection-required"], { canApply: false, geometryType: null, issues: [{ code: "projection_required", message: "The pair is not in degrees. Choose the projection." }] });
    expect(panelNotice(berlin)).toEqual({ kind: "not-degrees", text: "These numbers are not degrees. Choose the projection they are in." });
    expect(mapNotice(berlin)).toBe("Nothing can be drawn until the projection is chosen.");
    expect(countSentence(berlin)?.readable).toBe(0);
  });
  it("waits for a projection while one is missing, though a row reads as degrees by chance: nothing is drawn or counted as placed", () => {
    const reason = "These numbers are not degrees. Choose the projection they are in.";
    const mixed = answer(["readable", "unreadable", "unreadable"], { projectionSuggestion: { epsg: null, reason } });
    expect(awaitsProjection(mixed)).toBe(true);
    expect(panelNotice(mixed)).toEqual({ kind: "not-degrees", text: reason });
    expect(mapNotice(mixed)).toBe("Nothing can be drawn until the projection is chosen.");
    expect(readout(mixed, null)).toBeNull();
    expect(sampleCollection(mixed).features).toEqual([]);
    expect(awaitsProjection(answer(["readable"]))).toBe(false);
  });
  it("an issue keeps the API's own sentence, and is the projection field's where it is about the projection that was chosen", () => {
    const declared = "The column says that it is in EPSG:999999, a projection that cannot be used here.";
    expect(panelNotice(answer(["unreadable"], { canApply: false, issues: [{ code: "unsupported_projection", message: declared }] }))).toEqual({ kind: "issue", text: declared });
    const unsupported = answer(["unreadable"], { canApply: false, choice: { format: "pair", columns: ["x", "y"], epsg: 999999 }, issues: [{ code: "unsupported_projection", message: "The projection EPSG:999999 cannot be used here. Check the code, or choose another projection." }] });
    expect(panelNotice(unsupported)).toEqual({ kind: "projection", text: "The projection EPSG:999999 cannot be used here. Check the code, or choose another projection." });
    expect(mapNotice(unsupported)).toBe("The projection EPSG:999999 cannot be used here. Check the code, or choose another projection.");
    expect(mapNotice(answer(["readable"]))).toBeNull();
  });
  it("the ambiguity hint shows only when the candidate evidence lists both orientations for the chosen pair", () => {
    const both = candidate(["column06", "column07"], [{ lon: "column07", lat: "column06" }, { lon: "column06", lat: "column07" }]);
    expect(pairHint([both], pair)).toBe(true);
    expect(pairHint([both], { ...pair, columns: ["column06", "column07"] })).toBe(true);
    expect(pairHint([candidate(["column06", "column07"], [{ lon: "column07", lat: "column06" }])], pair)).toBe(false);
    expect(pairHint([both], { ...pair, columns: ["column08", "column09"] })).toBe(false);
    expect(pairHint([both], { ...pair, format: "wkt", columns: ["column01"] })).toBe(false);
  });
  it("the chosen columns are tagged as drawn and the sample's unreadable rows marked by their own index", () => {
    expect(columnTags(pair)).toEqual({ column07: "longitude", column06: "latitude" });
    expect(columnTags({ ...pair, format: "h3", columns: ["cell"] })).toEqual({ cell: "H3 cell" });
    expect(columnTags({ ...pair, format: "wkt", columns: ["geom_wkt"] })).toEqual({ geom_wkt: "geometry" });
    const marks = markedRows(answer(["readable", "unreadable", "missing", "projection-required"]));
    expect(marks).toEqual([false, true, false, true]);
  });
  it("a chosen column named __proto__ is tagged as an own property, never through the prototype", () => {
    const tags = columnTags({ ...pair, columns: ["__proto__", "lat"] });
    expect(Object.hasOwn(tags, "__proto__")).toBe(true);
    expect(tags.lat).toBe("latitude");
    expect(Object.hasOwn(columnTags({ ...pair, format: "wkt", columns: ["__proto__"] }), "__proto__")).toBe(true);
  });
  it("the readout names the sampled count, the drawn type and the projection the answer was read under", () => {
    expect(readout(answer(["readable", "unreadable"], { choice: { format: "pair", columns: ["column07", "column06"], epsg: 25833 } }), null))
      .toEqual(["1 of 2 sampled rows", "Points", "ETRS89 / UTM 33N"]);
    expect(readout(answer(["readable"], { geometryType: null, choice: { format: "h3", columns: ["cell"] } }), null)).toEqual(["1 of 1 sampled rows", "Geometry", "WGS 84"]);
    expect(readout(answer(["readable"], { geometryType: "MULTILINESTRING" }), null)?.[1]).toBe("Lines");
    expect(readout(answer(["unreadable"]), null)).toBeNull();
  });
});
