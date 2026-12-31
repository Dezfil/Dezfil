import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GeometryCandidate } from "@/lib/geometry-evidence";
import { AMBIGUOUS_PAIR } from "../set-geometry/derivations";
import { CLOSED_STATE, type PanelController, type PanelState } from "../set-geometry/panel-controller";
import { KEEP_SENTENCE } from "../set-geometry/SetGeometryPanel";
import type { GeometryInspection, GeometryPreview } from "../set-geometry/types";
import { ColumnMatchingStep } from "./ColumnMatchingStep";
import type { MatchingStep, MatchingStepState } from "./matching-step";

/**
 * The step's frame: the controls column with
 * the note under it, the grid heading naming the API's sample, the
 * reused grid with the picks tagged and the unreadable rows marked, and
 * the footer with the first-apply sentence and the two ways on. Markup
 * only; the look is the field round's.
 */
const controller = {
  getState: () => CLOSED_STATE, subscribe: () => () => {}, configure: vi.fn(), open: vi.fn(), openByAddress: vi.fn(), setFormat: vi.fn(), setColumn: vi.fn(),
  swap: vi.fn(), chooseProjection: vi.fn(), typeOtherCode: vi.fn(), apply: vi.fn(), cancel: vi.fn(), dismiss: vi.fn(),
} as unknown as PanelController;
const step = { getState: () => CLOSED_STATE, subscribe: () => () => {}, controller, configure: vi.fn(), open: vi.fn(), confirm: vi.fn(), cancel: vi.fn() } as unknown as MatchingStep;
const ambiguous: GeometryCandidate = {
  columns: ["lon", "lat"], format: "pair", signal: "content", rule: "content", strength: "weak",
  sample: { rows: 3, nonNull: 3, readable: 3 }, crs: { stance: "assumed", srid: null, label: "WGS 84 assumed" },
  degreeCompatible: true, reasons: [], applied: false, sourceRetained: true,
  orientations: [{ lon: "lon", lat: "lat" }, { lon: "lat", lat: "lon" }],
};
const inspection: GeometryInspection = {
  tableId: "t", revision: "r1", columns: [{ name: "id", type: "BIGINT" }, { name: "lon", type: "DOUBLE" }, { name: "lat", type: "DOUBLE" }],
  geometryColumn: null, geometryRecord: null, currentChoice: null, mode: "unmodified", candidates: [ambiguous],
};
const answer: GeometryPreview = {
  tableId: "t", revision: "r1", choice: { format: "pair", columns: ["lon", "lat"] }, canApply: true, issues: [], rowCount: 3, unreadableCount: 1, geometryType: "POINT",
  extent: [8, 50, 9, 51], degreeCompatible: true, projectionSuggestion: null, unreadableReason: null,
  sample: {
    rows: [
      { index: 0, values: { id: 1, lon: 8.57, lat: 50.05 }, status: "readable" },
      { index: 1, values: { id: 2, lon: null, lat: 50.06 }, status: "unreadable" },
    ],
    features: { type: "FeatureCollection", features: [] },
  },
};
const key = "r1|" + JSON.stringify({ format: "pair", columns: ["lon", "lat"] });
const open: PanelState = {
  ...CLOSED_STATE, phase: "open", inspection, mode: "first",
  choice: { format: "pair", columns: ["lon", "lat"], projection: { kind: "implicit", code: null, text: "" } },
  preview: { status: "ready", key, answerKey: key, answerRecord: null, message: null, answer },
};
const state = (panel: PanelState, over: Partial<MatchingStepState> = {}): MatchingStepState => ({ panel, lacks: null, rows: [], confirmable: false, busy: false, resolved: null, ...over });
const html = (s: MatchingStepState, waiting: string[] = []) => renderToStaticMarkup(<ColumnMatchingStep state={s} step={step} waiting={waiting} />);
const text = (h: string) => h.replace(/<[^>]+>/g, "");
const order = (h: string, parts: string[]) => parts.map((p) => h.indexOf(p)).every((at, i, all) => at >= 0 && (i === 0 || at > all[i - 1]));

describe("the column-matching step's frame", () => {
  it("the controls come first with the format and the pair, then the grid under its heading, then the footer with the first-apply sentence and the two ways on; why the step asks stands above them", () => {
    const h = html(state(open));
    expect(order(h, [">Format<", "Longitude · x", "Latitude · y", "Preview of the first 2 rows", "<table", KEEP_SENTENCE, "Keep without geometry", ">Set geometry<"])).toBe(true);
    expect(order(h, ["Dezfil could not tell for sure which columns hold the coordinates. Check the choice below.", ">Format<"])).toBe(true);
    const none = html(state({ ...open, inspection: { ...inspection, candidates: [] } }));
    expect(order(none, ["No columns look like coordinates. Choose them, or keep the file as a plain table.", ">Format<"])).toBe(true);
    expect(h).toContain('aria-label="Swap the two columns"');
    expect(h).toContain('aria-label="Projection"');
  });
  it("the ambiguous-pair hint is absent from the step, for a pair whose candidate evidence lists both orientations", () => {
    expect(text(html(state(open)))).not.toContain(AMBIGUOUS_PAIR);
  });
  it("the grid shows the answer's own rows with the chosen columns tagged and the unreadable row marked; the heading names the sample's count", () => {
    const h = html(state(open));
    expect(text(h)).toContain("Preview of the first 2 rows");
    expect(h.match(/data-pick="true"/g)?.length).toBe(2 + 2 * 2);
    expect(h).toContain(">longitude<");
    expect(h).toContain(">latitude<");
    expect(h.match(/<tr data-bad="true">/g)).toHaveLength(1);
    expect(h).toContain("8.57");
  });
  it("before a choice is made the grid shows the table's own rows, and the empty fields ask for a column", () => {
    const h = html(state({ ...open, inspection: { ...inspection, candidates: [] }, choice: { ...open.choice, columns: [] }, preview: CLOSED_STATE.preview }, { rows: [{ id: 7, lon: "Ada", lat: 3 }] }));
    expect(text(h)).toContain("Preview of the first row");
    expect(h).toContain(">Ada<");
    expect(h).not.toContain("data-pick");
    expect(h.match(/<option value="" selected="">Choose a column<\/option>/g)).toHaveLength(2);
    expect(html(state(open))).not.toContain("Choose a column");
  });
  it("a file that came in damaged says so first, in the words of the import's answer, and with it that it can be kept", () => {
    const h = html(state({ ...open, inspection: { ...inspection, candidates: [] } }, { lacks: "its lines look like several columns but came as one: check it for rows of different lengths" }));
    expect(order(h, ["Its lines look like several columns but came as one: check it for rows of different lengths.", "No columns look like coordinates. Choose them, or keep the file as a plain table.", ">Format<"])).toBe(true);
  });
  it("the note names the files waiting behind this one, and is absent when nothing waits", () => {
    expect(text(html(state(open)))).not.toContain("wait for this step");
    expect(text(html(state(open), ["berlin_addresses_utm.csv", "rhein_main_stations.csv"]))).toContain("2 more files wait for this step: berlin_addresses_utm.csv, rhein_main_stations.csv");
    expect(text(html(state(open), ["rhein_main_stations.csv"]))).toContain("1 more file waits for this step: rhein_main_stations.csv");
  });
  it("Set geometry follows the step's gate; while the set is in flight the way out is inert and Set geometry says it is busy", () => {
    expect(html(state(open))).toMatch(/<button[^>]*disabled[^>]*>Set geometry<\/button>/);
    expect(html(state(open, { confirmable: true }))).not.toMatch(/<button[^>]*disabled[^>]*>Set geometry<\/button>/);
    const busy = html(state({ ...open, applying: true }, { busy: true }));
    expect(busy).toMatch(/<button[^>]*disabled[^>]*>Keep without geometry<\/button>/);
    expect(busy).toMatch(/<button[^>]*aria-busy="true"[^>]*>/);
  });
  it("a refusal renders in the kit's error note, as the API worded it, with the controls still there", () => {
    const h = html(state({ ...open, refusal: "A geometry edit or refresh is already running for this dataset or import group." }));
    expect(h).toContain('role="alert"');
    expect(text(h)).toContain("A geometry edit or refresh is already running for this dataset or import group.");
    expect(h).toContain('aria-label="Swap the two columns"');
    const unopened = html(state({ ...CLOSED_STATE, openError: "The source of this dataset cannot carry a geometry choice." }));
    expect(text(unopened)).toContain("The source of this dataset cannot carry a geometry choice.");
    expect(text(unopened)).toContain("Keep without geometry");
    expect(unopened).not.toContain("data-matching-why");
  });
  it("while the inspection is in flight the frame stands with its footer and no controls, Set geometry off", () => {
    const h = html(state({ ...CLOSED_STATE, phase: "opening" }));
    expect(h).not.toContain(">Format<");
    expect(text(h)).toContain("Preview");
    expect(h).toMatch(/<button[^>]*disabled[^>]*>Set geometry<\/button>/);
  });
});
