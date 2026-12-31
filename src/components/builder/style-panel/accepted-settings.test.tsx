import { act, useEffect, useRef, useState } from "react";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { LayerStyle } from "@/lib/style/style";
import { defaultViz } from "@/lib/viz";
import { closePrivateState } from "../../auth/private-state";
import { aLayer, aMap } from "../../testing/a-map";
import { mountForm } from "../../testing/field-host";
import { wire } from "../../workflow-canvas/fetch-wire";
import { BuilderPreview } from "../BuilderPreview";
import type { LayerRenderData } from "../render-data";
import { StylePanel } from "../StylePanel";
import { NOTHING_UNSAVED } from "../unsaved/marks";
import { useBuilderMutations } from "../use-builder-mutations";
import { useStyleAppearanceCommit } from "../use-style-appearance-commit";

/**
 * Escape in a layer's fields, with the builder's own saves behind them: it
 * goes back to what the server accepted last, whatever the panel shows of a
 * change that is on its way or was refused.
 */
vi.mock("../publish/draft-choices", () => ({ DraftChoicesProvider: ({ children }: { children: unknown }) => children, useDraft: () => ({}) }));

const by = (range: [number, number]) => ({ attribute: "pop", domain: [1, 100] as [number, number], range });
const drawn = { layerId: "collisions", ok: true, mode: "inline", geometryType: "POINT", featureCount: 1,
  geojson: { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [0, 0] } }] } } as unknown as LayerRenderData;

let page: ReturnType<typeof mountForm>, w: ReturnType<typeof wire>, saves: ReturnType<typeof useBuilderMutations>;
const previewed = vi.fn();
beforeEach(() => {
  page = mountForm();
  Object.assign(window, { location: { pathname: "/maps/map", origin: "http://instance.test" }, history: { state: null, pushState() {}, back() {} } });
  previewed.mockClear();
  w = wire();
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    const path = String(input);
    if (path.includes("/stats")) return Promise.resolve(Response.json({ field: "depth", kind: "numeric", numeric: true, min: 0, max: 100, bins: [] }));
    if (path.includes("/fields")) return Promise.resolve(Response.json({ styling: [{ name: "pop", type: "BIGINT", numeric: true, kind: "number" }],
      filterable: [{ name: "depth", type: "BIGINT", numeric: true, kind: "number" }], geometryColumns: ["geometry"] }));
    return w.fetch(input, init);
  });
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

function Builder({ stored }: { stored: MapWithLayers }) {
  const [map, setMap] = useState<MapWithLayers | null>(stored);
  const rendersRef = useRef({}), versions = useRef<Record<string, number>>({});
  const editor = useBuilderMutations({ mapId: stored.id, map, setMap, rendersRef, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
  const { applyMapResponse, sequence, patchLayer, authoritativeLayersRef } = editor;
  useEffect(() => { saves = editor; });
  useEffect(() => { sequence.accept(stored); applyMapResponse(stored as MapWithLayers & { editRevision: string }, false, Infinity); }, [sequence, applyMapResponse, stored]);
  const commit = useStyleAppearanceCommit({ sequence, authoritativeLayersRef, appearancePreviewVersionRef: versions, clearAppearanceDraft: () => {}, patchLayer });
  const layer = map!.layers[0], nothing = () => {};
  return (
    <BuilderPreview map={map!} mutations={editor} unsaved={NOTHING_UNSAVED} basemapUrl={null} basemaps={[]}>
      <StylePanel layer={layer} render={drawn} onStyle={(style) => void patchLayer(layer.id, { style })}
        onStylePreview={(partial: Partial<LayerStyle>) => previewed(partial)} onStyleCommit={(partial) => commit(layer.id, partial)}
        onTooltip={nothing} onPopup={nothing} onViz={(viz) => void patchLayer(layer.id, { viz })}
        onFilters={async (filters) => (await patchLayer(layer.id, { filters })) !== null} />
    </BuilderPreview>
  );
}
async function open(over: Partial<Layer>) {
  const layer = aLayer(over);
  await page.render(<Builder stored={aMap({ layers: [layer], editRevision: "r0" } as Partial<MapWithLayers>)} />);
  await page.settle();
  return layer;
}
const turn = (work: () => unknown = () => {}) => act(async () => { await work(); await setImmediate(); });
const field = (label: string) => page.all("input").find((each) => each.getAttribute("aria-label") === label)!;
const sent = () => w.pending("PATCH", "/api/layers/collisions");
let revision = 0;
const accept = (layer: Layer) => turn(() => sent()[0].ok({ ...layer, editRevision: `r${revision += 1}` }));
const refuse = () => turn(() => sent()[0].refuse(400, "invalid_request", "Not this one."));
const leave = async (label: string) => { await page.leave(field(label), page.document.body); await turn(); };
/** Another window, an undo or the assistant: the same layer, stored anew. */
const elsewhere = (layer: Layer) => turn(() => saves.applyMapResponse({ ...aMap({ layers: [layer] }), editRevision: `r${revision += 1}` } as MapWithLayers & { editRevision: string }, false, Infinity));

describe("a size by data", () => {
  const MIN = "Point size minimum", MAX = "Point size maximum";
  const ends = () => [field(MIN).value, field(MAX).value];
  const sized = (range: [number, number]) => ({ style: { ...aLayer().style, pointRadiusBy: by(range) } });

  it("is drawn with each letter, saved once as it is left, and taken back as a whole until then", async () => {
    await open(sized([4, 20]));
    await page.typeIn(field(MIN), "1");
    await page.typeIn(field(MIN), "13");
    expect([ends(), previewed.mock.calls.at(-1), sent().length]).toEqual([["13", "20"], [{ pointRadiusBy: by([13, 20]) }], 0]);
    // Past the other end it moves neither: the map is as before the typing.
    await page.typeIn(field(MIN), "130");
    expect([ends(), previewed.mock.calls.at(-1), sent().length]).toEqual([["130", "20"], [{ pointRadiusBy: by([4, 20]) }], 0]);
    expect(await page.pressKey("Escape")).toBe(true);
    expect([ends(), previewed.mock.calls.at(-1)]).toEqual([["4", "20"], [{ pointRadiusBy: by([4, 20]) }]]);
    expect(await page.pressKey("Escape"), "nothing is typed any more").toBe(false);
    await leave(MIN);
    expect(sent()).toHaveLength(0);

    await page.typeIn(field(MAX), "3");
    await page.typeIn(field(MAX), "30");
    expect(ends(), "a first digit does not take the other end with it").toEqual(["4", "30"]);
    expect(page.wrong(field(MAX)), "a first digit is no mistake yet").toBeNull();
    await leave(MAX);
    expect(sent().map((call) => (call.body as { style: LayerStyle }).style.pointRadiusBy)).toEqual([by([4, 30])]);
  });

  it("goes back to the range that was accepted last, wherever it was changed", async () => {
    const layer = await open(sized([4, 20]));
    await page.typeIn(field(MIN), "10");
    await leave(MIN);
    await accept({ ...layer, ...sized([10, 20]) });
    await page.typeIn(field(MIN), "12");
    expect(await page.pressKey("Escape")).toBe(true);
    expect(ends()).toEqual(["10", "20"]);
    // Changed by somebody else while the field is typed in.
    await page.typeIn(field(MIN), "12");
    await elsewhere({ ...layer, ...sized([6, 40]) });
    expect(await page.pressKey("Escape")).toBe(true);
    expect(ends()).toEqual(["6", "40"]);
    // Typed on, it is saved beside the other end as that is by now.
    await page.typeIn(field(MIN), "12");
    await elsewhere({ ...layer, ...sized([6, 50]) });
    expect(ends()).toEqual(["12", "50"]);
    await leave(MIN);
    expect(sent().map((call) => (call.body as { style: LayerStyle }).style.pointRadiusBy)).toEqual([by([12, 50])]);
    await accept({ ...layer, ...sized([12, 50]) });
    // And while nothing is typed: leaving the field puts nothing back.
    await elsewhere({ ...layer, ...sized([7, 40]) });
    expect(ends()).toEqual(["7", "40"]);
    await leave(MIN);
    expect(sent()).toHaveLength(0);
  });

  it("does not go back to a range that was refused", async () => {
    await open(sized([4, 20]));
    await page.typeIn(field(MIN), "10");
    await leave(MIN);
    await refuse();
    expect(ends(), "it stays on the page").toEqual(["10", "20"]);
    await page.typeIn(field(MIN), "12");
    expect(await page.pressKey("Escape")).toBe(true);
    expect(ends()).toEqual(["4", "20"]);
    // Typed again after Escape, it goes on from the range that came back.
    await page.typeIn(field(MIN), "5");
    await leave(MIN);
    expect(sent().map((call) => (call.body as { style: LayerStyle }).style.pointRadiusBy)).toEqual([by([5, 20])]);
  });
});

describe("the other settings that are saved as their field is left", () => {
  it.each([
    ["a filter's lowest number", "depth minimum", { filters: [{ field: "depth", kind: "range" as const, min: 10, max: null }] }, "25", "40", "10"],
    ["the size of the cells", "Cell size value", { viz: { ...defaultViz("hexbin"), cellKm: 2 } as Layer["viz"] }, "3 km", "5 km", "2 km"],
  ])("%s does not go back to one that was refused", async (_what, label, over, first, second, accepted) => {
    await open(over);
    await page.typeIn(field(label), first);
    await leave(label);
    await refuse();
    expect(field(label).value).toBe(first);
    await page.typeIn(field(label), second);
    expect(await page.pressKey("Escape")).toBe(true);
    expect(field(label).value).toBe(accepted);
    await leave(label);
    expect([field(label).value, sent().length], "which is stored already").toEqual([accepted, 0]);
  });
});
