import { act, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { ExportImageDefinition } from "@/lib/export/image-definition";
import type { MapWidget } from "@/lib/widgets";
import { mountForm } from "../../testing/field-host";
import { aLayer, aMap } from "../../testing/a-map";
import type { RenderedLayer } from "../../map/MapCanvas";
import type { MapPresentationState } from "../use-map-presentation";
import type { LayerRenderData } from "../render-data";
import { ExportImageCard, type ExportStage } from "./ExportImageCard";
import type { ExportComposition } from "./ExportComposition";
import { builderExportStage } from "./export-stage";

/**
 * Download PNG pressed before the preview holds the whole map. The button is
 * busy, and the picture is taken once every layer is drawn, every widget has
 * its number and the legend stands, or once what does not come says why. What
 * takes too long is said, and a dialog that is closed downloads nothing.
 */

type Composed = ComponentProps<typeof ExportComposition>;
const preview = vi.hoisted(() => ({ props: null as unknown as Record<string, unknown>, taken: [] as unknown[] }));
vi.mock("./ExportComposition", () => ({ ExportComposition: (props: Record<string, unknown>) => { preview.props = props; return null; } }));
vi.mock("./download", () => ({ composeAndDownload: async (input: unknown) => { preview.taken.push(input); } }));
const composed = () => preview.props as unknown as Composed;

const map: MapWithLayers = aMap({ name: "Survey", layers: [aLayer({ id: "roads", name: "Roads" }), aLayer({ id: "stops", name: "Stops" })] });
const WIDGET = { id: "w", type: "formula", layerId: "roads", title: "N", field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true } as MapWidget;
const DATA = { type: "FeatureCollection", features: [] };
const answer = (over: Partial<LayerRenderData> = {}) => ({ ok: true, mode: "inline", geojson: DATA, ...over }) as unknown as LayerRenderData;
const BOTH = { roads: answer(), stops: answer() };
const SEED = { camera: { lng: 13.4, lat: 52.52, zoom: 11 }, canvasWidth: 960, mapStep: "s" as const, size: { width: 1920, height: 1440 } };

/** What the builder hands the dialog, as its own surfaces stand. */
const stage = ({ renders = BOTH, widgets = [WIDGET], values = "current", settle = {} }: {
  renders?: Record<string, LayerRenderData>; widgets?: MapWidget[]; values?: "loading" | "updating" | "current" | "failed"; settle?: MapPresentationState["dash"]["settleStates"];
} = {}): ExportStage => builderExportStage({
  map, theme: "light", basemap: { url: null, kind: "vector", attribution: [], labelTone: "light" }, seed: SEED, renders,
  presentation: {
    stagedLayers: map.layers.map((l) => ({ id: l.id, name: l.name, visible: true, style: l.style, tooltip: [], popup: [], viz: l.viz, geojson: renders[l.id]?.ok ? renders[l.id].geojson : null, tiles: null }) as RenderedLayer),
    canvasDims: {}, legendLayers: [], resolvableWidgets: widgets,
    dash: { values: null, valuesState: { status: values, error: null }, selections: [], settleStates: settle } as unknown as MapPresentationState["dash"],
  },
});

let page: ReturnType<typeof mountForm>;
const onClose = vi.fn();
const show = (of: ExportStage) => page.render(<ExportImageCard stage={of} onClose={onClose} />);
const pressed = () => page.press(page.one("[data-export-download]"));
const button = () => page.one("[data-export-download]").textContent;
/** The preview's canvas is there, and says when what it holds is drawn. */
const canvas = () => act(async () => { composed().onCaptureHandle!(async () => ({}) as HTMLCanvasElement); (composed().frameRef as { current: unknown }).current = {}; });
const drawn = (ready = true) => act(async () => composed().onReadiness?.(ready));
const placed = (ready = true) => act(async () => composed().onLegendPlacementReadiness?.(ready));
const time = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  vi.stubGlobal("requestAnimationFrame", (tell: (at: number) => void) => setTimeout(() => tell(0), 16));
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  preview.taken.length = 0;
  onClose.mockClear();
  page = mountForm();
});
afterEach(() => { page.unmount(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("a picture asked for before the preview holds the map", () => {
  it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
    ["a layer that has no answer yet", async () => { await show(stage({ renders: { roads: answer() } })); await drawn(); await placed(); }, () => show(stage())],
    ["a layer whose tiles are being made", async () => { await show(stage({ renders: { roads: answer(), stops: answer({ geojson: null, tiles: { state: "building" } } as never) } })); await drawn(); await placed(); }, () => show(stage())],
    ["layers that are not drawn yet", async () => { await show(stage()); await placed(); }, () => drawn()],
    ["a widget without its number", async () => { await show(stage({ values: "loading" })); await drawn(); await placed(); }, () => show(stage())],
    ["a widget whose number is counted again", async () => { await show(stage({ values: "updating" })); await drawn(); await placed(); }, () => show(stage())],
    ["a selection that is not on its layer yet", async () => { await show(stage({ settle: { roads: { status: "loading", error: null } } })); await drawn(); await placed(); }, () => show(stage())],
    ["the legend's place", async () => { await show(stage()); await drawn(); }, () => placed()],
  ])("waits for %s, busy, and is taken by itself then", async (_, begin, comes) => {
    await begin(); await canvas(); await time(1_000);
    await pressed(); await time(5_000);
    expect([button(), preview.taken.length, page.all('[role="alert"]').length]).toEqual(["Preparing image…", 0, 0]);
    await comes(); await time(1_000);
    expect([preview.taken.length, button()]).toEqual([1, "Download PNG"]);
  });

  it("waits for no widget where none is shown that counts", async () => {
    await show(stage({ widgets: [], values: "loading" })); await canvas(); await drawn(); await placed(); await time(1_000);
    await pressed(); await time(1_000);
    expect(preview.taken).toHaveLength(1);
  });

  it("is not held by a layer or a number that failed, and says so in the picture", async () => {
    const failed = { ok: false, error: { code: "sql_error", message: "The table stops is gone." } } as unknown as LayerRenderData;
    const settle = { roads: { status: "failed" as const, error: { code: "internal", message: "Out of memory." } } };
    await show(stage({ renders: { roads: answer(), stops: failed }, values: "failed", settle })); await canvas(); await drawn(); await placed(); await time(1_000);
    await pressed(); await time(1_000);
    expect(preview.taken).toHaveLength(1);
    expect(composed().failures).toEqual(["Stops: The table stops is gone.", "Selection not applied to “Roads”: Out of memory."]);
    // The canvas counts what it draws, so it is handed what can be drawn.
    expect(composed().map.layers.map(({ id }) => id)).toEqual(["roads"]);
  });

  it("is taken as the options stand then, not as they stood at the press", async () => {
    await show(stage()); await canvas(); await placed(); await time(1_000);
    await pressed();
    await page.press(page.all('[role="radio"]').find((each) => each.textContent.includes("16:9"))!);
    await drawn(); await time(1_000);
    expect((preview.taken[0] as { definition: ExportImageDefinition }).definition.size).toEqual({ width: 1920, height: 1080 });
  });

  it("goes on waiting where a part that stood is not there any more", async () => {
    await show(stage({ values: "loading" })); await canvas(); await drawn(); await placed(); await time(1_000);
    await pressed();
    // The numbers make the cards taller, and the legend looks for its place again.
    await act(async () => { composed().onLegendPlacementReadiness?.(true); });
    await show(stage()); await placed(false); await time(1_000);
    expect(preview.taken).toHaveLength(0);
    await placed(); await time(1_000);
    expect(preview.taken).toHaveLength(1);
  });

  it("gives what has come the frames to move the legend, which finds its place again after them", async () => {
    await show(stage({ values: "loading" })); await canvas(); await drawn(); await placed(); await time(1_000);
    await pressed(); await show(stage());
    // One frame sees the taller cards, one measures, one draws the legend in
    // its new place, and one gives the credit under it a ground.
    await time(16 * 4);
    expect(preview.taken).toHaveLength(0);
    await time(1_000);
    expect(preview.taken).toHaveLength(1);
  });

  it("stops after half a minute, says that the map is still being drawn, and waits again on another try", async () => {
    await show(stage({ values: "loading" })); await canvas(); await drawn(); await placed(); await time(1_000);
    await pressed(); await time(29_000);
    expect(button()).toBe("Preparing image…");
    await time(2_000);
    expect([button(), preview.taken.length]).toEqual(["Download PNG", 0]);
    expect(page.one("[data-export-foot]").textContent).toContain("The map is still being drawn, and you can try again in a moment.");
    await show(stage()); await time(60_000);
    expect(preview.taken).toHaveLength(0);
    await page.press(page.button("Try again")); await time(1_000);
    expect(preview.taken).toHaveLength(1);
  });

  it("can be given up by closing the dialog, which downloads nothing", async () => {
    await show(stage({ values: "loading" })); await canvas(); await drawn(); await placed(); await time(1_000);
    await pressed();
    expect(page.button("Close").hasAttribute("disabled")).toBe(false);
    await page.press(page.button("Close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    await page.render(null); await time(60_000);
    expect(preview.taken).toHaveLength(0);
  });

  it("says at once that this browser draws no map", async () => {
    await show(stage()); await canvas(); await placed();
    await pressed();
    await act(async () => composed().onInitialWebGLFailure!("No map can be drawn here.")); await time(1_000);
    expect([button(), preview.taken.length]).toEqual(["Download PNG", 0]);
    expect(page.one("[data-export-foot]").textContent).toContain("No map can be drawn here.");
  });
});
