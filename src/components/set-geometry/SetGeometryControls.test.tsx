import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GeometryCandidate } from "@/lib/geometry-evidence";
import { AMBIGUOUS_PAIR } from "./derivations";
import { CLOSED_STATE, type PanelController, type PanelState } from "./panel-controller";
import { SetGeometryControls } from "./SetGeometryControls";
import type { GeometryInspection, GeometryPreview } from "./types";

/**
 * A surface that draws no map says so, and nothing in the controls sends the person to one: the
 * ambiguous-pair hint is left out, and the line about a suggested projection ends before the map.
 * The pair here is genuinely ambiguous, its candidate evidence listing both orientations, so the
 * absence assertion can fail.
 */
const controller = {
  getState: () => CLOSED_STATE, subscribe: () => () => {}, configure: vi.fn(), open: vi.fn(), openByAddress: vi.fn(), setFormat: vi.fn(), setColumn: vi.fn(),
  swap: vi.fn(), chooseProjection: vi.fn(), typeOtherCode: vi.fn(), apply: vi.fn(), cancel: vi.fn(), dismiss: vi.fn(),
} as unknown as PanelController;
const ambiguous: GeometryCandidate = {
  columns: ["a", "b"], format: "pair", signal: "content", rule: "content", strength: "weak",
  sample: { rows: 3, nonNull: 3, readable: 3 }, crs: { stance: "assumed", srid: null, label: "WGS 84 assumed" },
  degreeCompatible: true, reasons: [], applied: false, sourceRetained: true,
  orientations: [{ lon: "a", lat: "b" }, { lon: "b", lat: "a" }],
};
const inspection: GeometryInspection = {
  tableId: "t", revision: "r1", columns: [{ name: "id", type: "BIGINT" }, { name: "a", type: "DOUBLE" }, { name: "b", type: "DOUBLE" }],
  geometryColumn: null, geometryRecord: null, currentChoice: null, mode: "unmodified", candidates: [ambiguous],
};
const state: PanelState = {
  ...CLOSED_STATE, phase: "open", inspection, mode: "first",
  choice: { format: "pair", columns: ["a", "b"], projection: { kind: "implicit", code: null, text: "" } },
};
const text = (h: string) => h.replace(/<[^>]+>/g, "");

describe("the shared controls on a surface with and without a map", () => {
  it("by default, the hint shows for a pair whose candidate evidence lists both orientations: the dataset panel's behavior as merged", () => {
    const h = renderToStaticMarkup(<SetGeometryControls state={state} controller={controller} />);
    expect(text(h)).toContain(AMBIGUOUS_PAIR);
  });
  it("asked to omit it, the same ambiguous pair renders no hint and no replacement copy, with the pair fields and the swap still there", () => {
    const h = renderToStaticMarkup(<SetGeometryControls state={state} controller={controller} hasMap={false} />);
    expect(text(h)).not.toContain(AMBIGUOUS_PAIR);
    expect(text(h)).not.toContain("swap");
    expect(text(h)).toContain("Longitude · x");
    expect(text(h)).toContain("Latitude · y");
    expect(h).toContain('aria-label="Swap the two columns"');
  });
});

describe("a projection code that cannot be used", () => {
  const WORDS = "The projection EPSG:99999999 cannot be used here. Check the code, or choose another projection.";
  it("is said under the code field, which names the message, and nowhere above the projection", () => {
    const h = renderToStaticMarkup(<SetGeometryControls controller={controller} hasMap={false} state={{
      ...state, choice: { format: "pair", columns: ["a", "b"], projection: { kind: "other", code: 99999999, text: "99999999" } },
      preview: preview({ choice: { format: "pair", columns: ["a", "b"], epsg: 99999999 }, issues: [{ code: "unsupported_projection", message: WORDS }] }),
    }} />);
    expect(h.split(">Projection")[0]).not.toContain(WORDS);
    const code = /<input[^>]*aria-label="EPSG code"[^>]*>/.exec(h)![0];
    expect(code).toContain('aria-invalid="true"');
    const id = /aria-describedby="([^"]+)"/.exec(code)![1];
    const message = h.indexOf(`<p data-notice="projection" id="${id}"`);
    expect(message).toBeGreaterThan(h.indexOf(code));
    expect(text(h.slice(message))).toMatch(new RegExp(`^${WORDS.replaceAll(".", "\\.")}`));
  });
});

const NOT = "These numbers are not degrees.";
const preview = (answer: Partial<GeometryPreview>): PanelState["preview"] => ({
  status: "ready", key: "k", answerKey: "k", answerRecord: null, message: null,
  answer: {
    tableId: "t", revision: "r1", choice: { format: "pair", columns: ["a", "b"] }, canApply: false, issues: [], rowCount: 2, unreadableCount: 0, geometryType: null,
    extent: null, degreeCompatible: false, projectionSuggestion: null, unreadableReason: null,
    sample: { rows: [{ index: 0, values: {}, status: "projection-required" }, { index: 1, values: {}, status: "projection-required" }], features: { type: "FeatureCollection", features: [] } },
    ...answer,
  },
});
const draw = (over: Partial<PanelState>, hasMap = true) => renderToStaticMarkup(<SetGeometryControls state={{ ...state, ...over }} controller={controller} hasMap={hasMap} />);
/** The line under the projection field, and whether the field names it. */
const line = (h: string) => {
  const [, id, words] = /<p id="([^"]+)"[^>]*(?:data-projection-line|data-notice="not-degrees")[^>]*>(.*?)<\/p>/s.exec(h) ?? [];
  return id === undefined ? null : { words: text(words), named: h.includes(`aria-describedby="${id}"`), announced: /role="status"[^>]*><p id=/.test(h) };
};

describe("the projection of numbers that are not degrees", () => {
  const suggested: Partial<PanelState> = {
    choice: { format: "pair", columns: ["a", "b"], projection: { kind: "suggested", code: 25833, text: "" } },
    suggestedBecause: `${NOT} This projection puts the rows next to your other data.`,
  };
  it("stands in the field when it was suggested, with the reason under it, and the map only where there is one", () => {
    const h = draw(suggested);
    expect(h).toMatch(/<option value="25833" selected="">/);
    expect(line(h)).toEqual({ words: `${NOT} This projection puts the rows next to your other data. Check the map.`, named: true, announced: true });
    expect(line(draw(suggested, false))?.words).toBe(`${NOT} This projection puts the rows next to your other data.`);
  });

  it("is an empty field to choose in when none was suggested, whether or not a row reads as degrees", () => {
    const reason = `${NOT} Choose the projection they are in.`;
    for (const canApply of [false, true]) {
      const h = draw({ preview: preview({ canApply, projectionSuggestion: { epsg: null, reason } }) });
      expect(h).toMatch(/<option value="" selected="">Choose a projection<\/option>/);
      expect(h).toContain('data-attn="true"');
      expect(line(h)).toEqual({ words: reason, named: true, announced: true });
      expect(text(h).includes("sampled rows"), "no count for one row that reads by chance").toBe(!canApply);
    }
  });

  it("keeps a chosen WGS 84 in the field and says that it is wrong", () => {
    const h = draw({
      choice: { format: "pair", columns: ["a", "b"], projection: { kind: "explicit", code: 4326, text: "" } },
      preview: preview({ choice: { format: "pair", columns: ["a", "b"], epsg: 4326 }, issues: [{ code: "projection_required", message: "The API's words." }] }),
    });
    expect(h).toMatch(/<option value="4326" selected="">/);
    expect(line(h)?.words).toBe(`${NOT} Choose the projection they are in.`);
  });

  it("has no line where nothing is missing", () => {
    expect(line(draw({}))).toBeNull();
    expect(draw({})).not.toContain("aria-describedby");
  });
});

describe("rows that cannot be read", () => {
  const reason = "“N 13° 24′” in a is not a number.";
  const unread = (over: Partial<GeometryPreview>) => preview({
    canApply: true, degreeCompatible: null, unreadableCount: 2, unreadableReason: reason,
    sample: { rows: [0, 1].map((index) => ({ index, values: {}, status: "unreadable" })), features: { type: "FeatureCollection", features: [] } }, ...over,
  });
  it("are counted, with the reason under the count, on a surface with a map and without", () => {
    for (const hasMap of [true, false]) expect(text(draw({ preview: unread({}) }, hasMap))).toMatch(new RegExp(`0 of 2 sampled rows can be read\\.${reason}$`));
  });
  it("have no line of their own without one, or while a projection is missing", () => {
    expect(draw({ preview: unread({ unreadableReason: null }) })).not.toContain("data-unreadable-reason");
    expect(text(draw({ preview: unread({ projectionSuggestion: { epsg: null, reason: NOT } }) }))).not.toContain(reason);
  });
});

describe("the column fields", () => {
  it("show the name alone, with the kind over it in the open list, and a long name whole in a hint", () => {
    const long = "coordinate_longitude_wgs84";
    const h = draw({
      inspection: { ...inspection, columns: [...inspection.columns, { name: long, type: "FLOAT" }, { name: "note", type: "VARCHAR" }] },
      choice: { format: "pair", columns: [long, "b"], projection: { kind: "implicit", code: null, text: "" } },
    });
    expect(h).toContain(`<optgroup label="Decimal"><option value="a" title="DOUBLE">a</option><option value="b" title="DOUBLE">b</option><option value="${long}" title="FLOAT" selected="">${long}</option></optgroup>`);
    expect(h).toContain('<optgroup label="Text"><option value="note" title="VARCHAR">note</option></optgroup>');
    expect(h.match(/data-hint="[^"]*"/g)?.filter((hint) => hint.includes("coordinate"))).toEqual([`data-hint="${long}"`]);
  });
});
