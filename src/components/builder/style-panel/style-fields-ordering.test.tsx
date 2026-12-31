import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { setImmediate } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { normalizeStyle } from "@/lib/style/style";
import { defaultViz } from "@/lib/viz";
import { DocumentEditorContext } from "../../document-editor-context";
import { installDomHost } from "../../testing/dom-host";
import { wire } from "../../workflow-canvas/fetch-wire";
import { HoverFieldsSections } from "./HoverFieldsSections";
import { useStyleEditing } from "./use-style-editing";
import { useBuilderMutations } from "../use-builder-mutations";

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals(); });
const flush = async (work: () => void) => act(async () => { work(); await setImmediate(); });
const fields = (...names: string[]) => ({
  styling: names.map(name => ({ name, type: "VARCHAR", numeric: false, kind: "text" })),
  filterable: [], geometryColumns: [],
});

function mountFields(tooltip: string[] | null = null, type: "hexbin" | "points" = "hexbin") {
  const host = installDomHost();
  const container = host.document.createElement("div"); host.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const onTooltip = vi.fn(), onPopup = vi.fn();
  const layer = { id: "layer", sql: "SELECT * FROM stations", style: normalizeStyle({}), viz: defaultViz(type), tooltip, popup: null } as Layer;
  const initial = { id: "map", editRevision: "initial", layers: [layer], widgetsPublished: true } as unknown as MapWithLayers;
  let editor!: ReturnType<typeof useBuilderMutations>;
  function Fields({ layer }: { layer: Layer }) {
    const { stylingFields, switchViz } = useStyleEditing({ layer, onStyle() {}, onViz: viz => { void editor.patchLayer(layer.id, { viz }); } });
    return <>
      <button onClick={() => switchViz("hexbin")}>Hex bins</button>
      <button onClick={() => switchViz("points")}>Points</button>
      <HoverFieldsSections layer={layer} fields={stylingFields} onTooltip={onTooltip} onPopup={onPopup} />
    </>;
  }
  function Builder() {
    const [map, setMap] = useState<MapWithLayers | null>(initial);
    editor = useBuilderMutations({ mapId: "map", map, setMap, rendersRef: { current: {} }, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
    if (!editor.sequence.revision) {
      editor.sequence.accept(initial);
      editor.serverMapRef.current = initial;
      editor.authoritativeLayersRef.current = { layer };
    }
    return <DocumentEditorContext.Provider value={editor}><Fields layer={map!.layers[0]} /></DocumentEditorContext.Provider>;
  }
  return {
    get editor() { return editor; },
    layer, initial, onTooltip,
    mount: () => flush(() => root.render(<Builder />)),
    accept: (next: Layer) => flush(() => editor.applyMapResponse({ ...initial, layers: [next] }, false, Infinity)),
    choose: (label: string) => flush(() => container.querySelectorAll("button").find(button => button.textContent === label)!.click()),
    untick: (field: string) => flush(() => container.querySelectorAll("label").find(label => label.textContent === field)!.querySelector("input")!.click()),
    switches: () => container.querySelectorAll('[role="switch"]'),
    names: () => container.querySelectorAll('input[type="checkbox"]').filter(input => input.getAttribute("role") !== "switch").map(input => input.parentElement?.textContent),
  };
}

it("waits for a visualization save before offering its tooltip and popup fields", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields();
  await panel.mount();
  await flush(() => w.pending("GET", "/api/layers/layer/fields")[0].ok(fields("value", "count")));
  expect(panel.switches().every(input => !input.disabled)).toBe(true);

  const points = { ...panel.layer, viz: defaultViz("points") };
  await panel.choose("Points");
  expect(w.pending("GET", "/api/layers/layer/fields")).toHaveLength(0);
  expect(panel.switches().every(input => input.disabled)).toBe(true);
  expect(panel.names()).toEqual([]);
  await flush(() => w.pending("PATCH", "/api/layers/layer")[0].ok(points));
  expect(w.pending("GET", "/api/layers/layer/fields")).toHaveLength(1);
  await flush(() => w.pending("GET", "/api/layers/layer/fields")[0].ok(fields("name")));
  expect(panel.switches().every(input => !input.disabled)).toBe(true);
  await flush(() => { const input = panel.switches()[1]; input.checked = false; input.click(); });
  expect(panel.onTooltip).toHaveBeenLastCalledWith(["name"]);
  await panel.accept({ ...points, tooltip: ["name"] });
  await flush(() => w.pending("GET", "/api/layers/layer/fields").forEach(read => read.ok(fields("name"))));
  expect(panel.names()).toEqual(["name"]);
});

it("discards a superseded field response even when its body arrives last", async () => {
  let releaseBody!: (value: unknown) => void;
  const body = new Promise(resolve => { releaseBody = resolve; });
  const fetcher = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: () => body })
    .mockResolvedValueOnce(Response.json(fields("name")));
  vi.stubGlobal("fetch", fetcher);
  const panel = mountFields(["name"]);
  await panel.mount();
  await panel.accept({ ...panel.layer, viz: defaultViz("points") });
  expect(panel.names()).toEqual(["name"]);
  await flush(() => releaseBody(fields("value", "count")));
  expect(panel.names()).toEqual(["name"]);
});

it("keeps cached point fields unavailable through earlier map saves and its own held visualization write", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields(null, "points");
  const { layer, initial, switches } = panel;
  const expectUnavailable = () => {
    expect(switches().map(input => input.disabled)).toEqual([true, true, true]);
    expect(w.pending("GET", "/api/layers/layer/fields")).toHaveLength(0);
  };
  await panel.mount();
  await flush(() => w.pending("GET", "/api/layers/layer/fields")[0].ok(fields("name")));
  expect(switches().map(input => input.disabled)).toEqual([false, false, false]);

  await flush(() => { void panel.editor.patchMap({ widgetsPublished: false }); });
  await flush(() => { void panel.editor.patchMap({ widgetsPublished: true }); });
  await panel.choose("Hex bins");
  await panel.choose("Points");
  expect(w.pending("PATCH", "/api/layers/layer")).toHaveLength(0);
  expectUnavailable();
  await flush(() => w.pending("PATCH", "/api/maps/map")[0].ok({ ...initial, widgetsPublished: false, editRevision: "widgets-off" }));
  expect(w.pending("PATCH", "/api/layers/layer")).toHaveLength(0);
  expectUnavailable();
  await flush(() => w.pending("PATCH", "/api/maps/map")[0].ok({ ...initial, editRevision: "widgets-on" }));
  expect(w.pending("PATCH", "/api/layers/layer")[0].body).toMatchObject({ viz: { type: "hexbin" } });
  expectUnavailable();
  await flush(() => w.pending("PATCH", "/api/layers/layer")[0].ok({ ...layer, viz: defaultViz("hexbin"), editRevision: "hexbin" }));
  const points = w.pending("PATCH", "/api/layers/layer")[0];
  expect(points.body).toMatchObject({ viz: { type: "points" } });
  expect(points.headers.get("X-Edit-Revision")).toBe("hexbin");
  expectUnavailable();
  // A later unrelated save must not delay reading this accepted layer.
  await flush(() => { void panel.editor.patchMap({ name: "Later name" }); });
  await flush(() => points.ok({ ...layer, editRevision: "points" }));
  expect(w.pending("PATCH", "/api/maps/map")).toHaveLength(1);
  expect(switches().map(input => input.disabled)).toEqual([true, true, true]);
  expect(w.pending("GET", "/api/layers/layer/fields")).toHaveLength(1);
  await flush(() => w.pending("GET", "/api/layers/layer/fields")[0].ok(fields("name")));
  expect(switches().map(input => input.disabled)).toEqual([false, false, false]);
});

it.each([
  // The map takes no more changes: the fields stay to be read, and the panel around them is held.
  ["refused for a newer version", [false, false, false]],
  ["body failure", [true, true, true]],
] as const)("asks for no fields again after a visualization save is %s", async (outcome, off) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields();
  await panel.mount();
  await flush(() => w.pending("GET", "/api/layers/layer/fields")[0].ok(fields("value", "count")));
  await panel.choose("Points");
  const save = w.pending("PATCH", "/api/layers/layer")[0];
  await flush(() => outcome !== "body failure"
    ? save.refuse(409, "stale_revision", "This item has changed. Reload it before trying again.")
    : save.bodyFailure());
  // The refusal counts once the stored map shows that it is not this page's own save.
  await flush(() => w.pending("GET", "/api/maps/map").forEach(read => read.ok(panel.initial)));
  expect(panel.editor.stale).toBe(outcome !== "body failure");
  expect(w.pending("GET", "/api/layers/layer/fields")).toHaveLength(0);
  expect(panel.switches().map(input => input.disabled)).toEqual(off);
});

/** The switches of the tooltip section and of the pop-up's, by their names. */
const names = (panel: ReturnType<typeof mountFields>) => panel.switches().map(input => input.parentElement?.textContent);
const turn = (panel: ReturnType<typeof mountFields>, at: number, on: boolean) =>
  flush(() => { const input = panel.switches()[at]; input.checked = on; input.click(); });

it.each([
  ["the automatic fields", null],
  ["the fields that were picked", ["name", "year"]],
])("switches a layer's tooltip off and brings back %s", async (_, tooltip) => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields(tooltip, "points");
  const read = () => flush(() => w.pending("GET", "/api/layers/layer/fields").forEach(call => call.ok(fields("name", "year", "kind"))));
  await panel.mount(); await read();
  expect(names(panel)).toEqual(["Show tooltip", "Automatic (first fields)", "Automatic (first fields)"]);
  await turn(panel, 0, false);
  expect(panel.onTooltip).toHaveBeenLastCalledWith([]);
  await panel.accept({ ...panel.layer, tooltip: [] }); await read();
  // Off, it has nothing more to say; the pop-up's section stands as it was.
  expect(names(panel)).toEqual(["Show tooltip", "Automatic (first fields)"]);
  expect([panel.switches()[0].checked, panel.names()]).toEqual([false, []]);
  await turn(panel, 0, true);
  expect(panel.onTooltip).toHaveBeenLastCalledWith(tooltip);
});

it("takes the last field away as switching off, and has it again on switching on", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields(["name"], "points");
  await panel.mount();
  await flush(() => w.pending("GET", "/api/layers/layer/fields")[0].ok(fields("name", "year")));
  await panel.untick("name");
  expect(panel.onTooltip).toHaveBeenLastCalledWith([]);
  await panel.accept({ ...panel.layer, tooltip: [] });
  await flush(() => w.pending("GET", "/api/layers/layer/fields").forEach(call => call.ok(fields("name", "year"))));
  expect(panel.switches()[0].checked).toBe(false);
  await turn(panel, 0, true);
  expect(panel.onTooltip).toHaveBeenLastCalledWith(["name"]);
});

it("comes on with the automatic fields where the tooltip was off before the panel opened", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields([], "points");
  await panel.mount();
  await flush(() => w.pending("GET", "/api/layers/layer/fields")[0].ok(fields("name", "year")));
  expect(panel.switches()[0].checked).toBe(false);
  await turn(panel, 0, true);
  expect(panel.onTooltip).toHaveBeenLastCalledWith(null);
});

it("brings back only fields the layer still has", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields(["name"], "points");
  const read = (...there: string[]) => flush(() => w.pending("GET", "/api/layers/layer/fields").forEach(call => call.ok(fields(...there))));
  await panel.mount(); await read("name", "year");
  await panel.accept({ ...panel.layer, tooltip: [] }); await read("name", "year");
  // Drawn as cells, the layer has none of its points' fields.
  await panel.accept({ ...panel.layer, viz: defaultViz("hexbin"), tooltip: [] }); await read("value", "count");
  await turn(panel, 0, true);
  expect(panel.onTooltip).toHaveBeenLastCalledWith(null);
});

it("brings back what the layer had last, not what an undo took away", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const panel = mountFields(["name"], "points");
  const read = () => flush(() => w.pending("GET", "/api/layers/layer/fields").forEach(call => call.ok(fields("name", "year"))));
  await panel.mount(); await read();
  // Off, on, a field more, off, then undone step by step to the first off.
  for (const tooltip of [[], ["name"], ["name", "year"], [], ["name", "year"], ["name"], []]) { await panel.accept({ ...panel.layer, tooltip }); await read(); }
  await turn(panel, 0, true);
  expect(panel.onTooltip).toHaveBeenLastCalledWith(["name"]);
});
