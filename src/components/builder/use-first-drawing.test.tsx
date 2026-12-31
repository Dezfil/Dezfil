import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultStyle } from "@/lib/style/defaults";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { CameraHandle } from "../map/camera-handle";
import type { RenderedLayer } from "../map/MapCanvas";
import { SettleStatus } from "../widgets/SettleStatus";
import { installDomHost } from "../testing/dom-host";
import type { LayerRenderData } from "./render-data";
import { awaitsFirstDrawing, SAID_AFTER_MS, useDrawnTiles, useLayersLoading, useTilesNotComing } from "./use-first-drawing";
import { mapWidgetEndpoints, useMapPresentation } from "./use-map-presentation";

/**
 * The map's sign that layers are loading: said while a visible layer has
 * nothing on the map and is still coming, only once that has lasted a
 * moment, and gone when the layer is drawn or has failed.
 */

const layer = (over: Partial<RenderedLayer> = {}): RenderedLayer => ({
  id: "quakes", name: "Quakes", style: defaultStyle(null), visible: true, geojson: null, tiles: null, ...over,
});
const collection = { type: "FeatureCollection", features: [] };
const answer = (over: Partial<LayerRenderData>): LayerRenderData => ({ layerId: "quakes", ok: true, ...over });
const tiles = { url: "/tiles/quakes/{z}/{x}/{y}" };
const none = new Set<string>();

describe("awaitsFirstDrawing", () => {
  it("waits for a visible layer's answer, and no longer once it holds data, even none", () => {
    expect(awaitsFirstDrawing(layer(), undefined, none)).toBe(true);
    expect(awaitsFirstDrawing(layer({ geojson: collection }), answer({ mode: "inline", geojson: collection }), none)).toBe(false);
  });
  it("waits while tiles are built and until the first ones in view have drawn", () => {
    expect(awaitsFirstDrawing(layer(), answer({ mode: "tiled", tiles: { state: "building" } }), none)).toBe(true);
    const ready = answer({ mode: "tiled", tiles: { state: "ready", url: tiles.url } });
    expect(awaitsFirstDrawing(layer({ tiles }), ready, none)).toBe(true);
    expect(awaitsFirstDrawing(layer({ tiles }), ready, new Set(["quakes"]))).toBe(false);
  });
  it("does not wait for a hidden layer or one that failed", () => {
    expect(awaitsFirstDrawing(layer({ visible: false }), undefined, none)).toBe(false);
    expect(awaitsFirstDrawing(layer(), answer({ ok: false, error: { code: "network", message: "" } }), none)).toBe(false);
  });
});

describe("the sign", () => {
  let host: ReturnType<typeof installDomHost>;
  let root: ReturnType<typeof createRoot>;
  let drawn: (layerId: string) => void;
  beforeEach(() => {
    vi.useFakeTimers();
    host = installDomHost();
    const container = host.document.createElement("div");
    host.document.body.appendChild(container);
    root = createRoot(container as unknown as Element);
  });
  afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.useRealTimers(); });

  function Stage({ layers, renders }: { layers: RenderedLayer[]; renders: Record<string, LayerRenderData> }) {
    const { drawnTiles, onTilesDrawn } = useDrawnTiles();
    drawn = onTilesDrawn;
    return <SettleStatus states={{}} layerNames={{}} audience="author" onRetry={() => {}}
      layersLoading={useLayersLoading(layers, renders, drawnTiles)} />;
  }
  const show = (layers: RenderedLayer[], renders: Record<string, LayerRenderData> = {}) =>
    act(() => root.render(<Stage layers={layers} renders={renders} />));
  const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const sign = () => host.document.querySelector("[data-layers-loading]")?.textContent ?? null;

  it("comes after a moment and goes with the drawing", () => {
    show([layer()]);
    pass(SAID_AFTER_MS - 1);
    expect(sign()).toBeNull();
    pass(1);
    expect(sign()).toBe("Loading layers…");
    show([layer({ geojson: collection })], { quakes: answer({ geojson: collection }) });
    expect(sign()).toBeNull();
  });

  it("never shows for a layer that draws sooner", () => {
    show([layer()]);
    pass(SAID_AFTER_MS - 100);
    show([layer({ geojson: collection })], { quakes: answer({ geojson: collection }) });
    pass(SAID_AFTER_MS * 5);
    expect(sign()).toBeNull();
  });

  it("goes when the layer fails", () => {
    show([layer()]);
    pass(SAID_AFTER_MS);
    show([layer()], { quakes: answer({ ok: false }) });
    expect(sign()).toBeNull();
  });

  it("stays over a tiled layer until its first tiles have drawn, and does not come back for later ones", () => {
    const renders = { quakes: answer({ mode: "tiled", tiles: { state: "ready", url: tiles.url } }) };
    show([layer({ tiles })], renders);
    pass(SAID_AFTER_MS);
    expect(sign()).toBe("Loading layers…");
    act(() => drawn("quakes"));
    expect(sign()).toBeNull();
    show([layer({ tiles: { url: "/tiles/quakes-2/{z}/{x}/{y}" } })], renders);
    pass(SAID_AFTER_MS * 2);
    expect(sign()).toBeNull();
  });

  it("tells the host of tiles that nothing will load: a hidden layer's, and all where the canvas could not start", () => {
    const told = vi.fn();
    const Host = ({ layers, failed = false }: { layers: RenderedLayer[]; failed?: boolean }) => { useTilesNotComing(layers, failed); return null; };
    const given = (id: string) => ({ url: `/tiles/${id}`, onShown: () => told(id) });
    const layers = [layer({ tiles: given("quakes") }), layer({ id: "wells", visible: false, tiles: given("wells") }), layer({ id: "roads", visible: false, geojson: collection })];
    act(() => root.render(<Host layers={layers} />));
    expect(told.mock.calls).toEqual([["wells"]]);
    told.mockClear();
    act(() => root.render(<Host layers={layers} failed />));
    expect(told.mock.calls).toEqual([["quakes"], ["wells"]]);
  });

  it("tells the host which address the tiles on the map came from, and which drawings they show", () => {
    const drawings = [{ tableId: "t", version: "v" }];
    const told = vi.fn(), failed = vi.fn(), out: { layers?: RenderedLayer[] } = {};
    const renders = { quakes: answer({ mode: "tiled", drawings, tiles: { state: "ready", url: tiles.url } }), wells: answer({ layerId: "wells", mode: "tiled", tiles: { state: "building" } }) };
    const stored = (id: string) => ({ id, name: id, sql: "", style: defaultStyle("POINT"), visible: true, viz: { type: "points" }, filters: [], tooltip: null, popup: null });
    const map = { id: "m", name: "Map", viewport: { lng: 0, lat: 0, zoom: 2 }, widgets: [], layers: [stored("quakes"), stored("wells")] } as unknown as MapWithLayers;
    const Probe = () => {
      out.layers = useMapPresentation({ map, renders, rendersRef: useRef(renders), mapRef: useRef<MapWithLayers | null>(map), onTilesShown: told, onTilesFailed: failed,
        endpoints: mapWidgetEndpoints("m", null), cameraRef: useRef<CameraHandle | null>(null), setFitBounds() {}, fail() {}, clearFailure() {} }).stagedLayers;
      return null;
    };
    renderToStaticMarkup(<Probe />);
    expect(out.layers!.map((l) => l.tiles?.url)).toEqual([tiles.url, undefined]);
    expect(told).not.toHaveBeenCalled();
    out.layers![0].tiles!.onShown!();
    expect(told.mock.calls).toEqual([["quakes", tiles.url, drawings]]);
    // Tiles that failed are a matter of the answer that named them, and a new
    // answer asks for them again, from the same address too.
    out.layers![0].tiles!.onFailed!();
    expect(failed.mock.calls).toEqual([[renders.quakes]]);
    expect(out.layers![0].tiles!.answer).toBe(renders.quakes);
  });

  it("is not part of a page that does not ask for it", () => {
    expect(renderToStaticMarkup(<SettleStatus states={{}} layerNames={{}} audience="reader" onRetry={() => {}} />)).toBe("");
  });
});
