import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bounds } from "@/lib/geo-bounds";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { HostElement, installDomHost } from "../testing/dom-host";
import { MapOpeningProvider } from "../map-opening";
import { loadFrames } from "./load-framing";
import type { LayerRenderData } from "./render-data";
import { useBuilderMutations, useBuilderReload } from "./use-builder-mutations";
import { useLayerRenders } from "./use-layer-renders";
import type { CameraHandle } from "../map/camera-handle";
import { isOpeningFrame } from "../map/opening-frame";

/**
 * A map opens at its saved view, which is what its card picture shows. The
 * builder frames its data on opening only when the page says the map has
 * no view of its own yet, and afterwards only when a load brings a layer it
 * did not have (an added layer comes into view); any other reload leaves
 * the camera alone.
 */

describe("which load frames the data", () => {
  it("frames the first load only when the page asks", () => {
    expect(loadFrames(null, ["a"], false)).toBe(false);
    expect(loadFrames(null, ["a"], true)).toBe(true);
  });
  it("frames a later load only when it brings a new layer", () => {
    const seen = new Set(["a", "b"]);
    expect(loadFrames(seen, ["a", "b"], true)).toBe(false);
    expect(loadFrames(seen, ["b"], true)).toBe(false);
    expect(loadFrames(seen, ["a", "b", "c"], false)).toBe(true);
    expect(loadFrames(seen, ["c"], false)).toBe(true);
  });
});

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** Each layer draws two points one degree apart, its own degree east. */
const drawn = (ids: readonly string[]) => Object.fromEntries(ids.map((id, i) => [id, {
  layerId: id, ok: true, geojson: { type: "FeatureCollection", features: [
    { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [10 + i, 50] } },
    { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [11 + i, 51] } },
  ] },
}])) as unknown as Record<string, LayerRenderData>;

async function openBuilder(framed: boolean | null, layers: string[], moved = false) {
  const host = installDomHost();
  vi.stubGlobal("HTMLElement", HostElement);
  const server = { layers };
  const body = () => ({ id: "m", name: "Map", viewport: { lng: 13.4, lat: 52.5, zoom: 10, pitch: 0, bearing: 0 },
    layers: server.layers.map(id => ({ id, mapId: "m", name: id, visible: true })), widgets: [], editRevision: "r" }) as unknown as MapWithLayers;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input) === "/api/maps/m" ? Response.json(body())
    : Response.json({ canUndo: false, canRedo: false, editRevision: "r" })));
  const fits: Bounds[] = [];
  let reload!: () => void;
  // Stable across renders, as the builder's own are: the load effect
  // depends on them.
  const replaceRenders = async (ids: readonly string[]) => drawn(ids);
  const setFitBounds = (bounds: Bounds | null | ((previous: Bounds | null) => Bounds | null)) => {
    if (bounds && typeof bounds !== "function") fits.push(bounds);
  };
  const setSelectedId = () => {}, setMapProjectId = () => {}, refreshLayer = async () => {}, whenPlaced = () => {}, cameraRef = { current: { moved: () => moved } as unknown as CameraHandle };
  function Builder() {
    const [map, setMap] = useState<MapWithLayers | null>(null);
    const rendersRef = useRef<Record<string, LayerRenderData>>({});
    const importFocusRef = useRef({ active: false });
    const mutations = useBuilderMutations({ mapId: "m", map, setMap, rendersRef, replaceRenders, setSelectedId, refreshLayer });
    reload = mutations.reload;
    useBuilderReload({ mapId: "m", mutations, importFocusRef, setMap, setMapProjectId, replaceRenders, setFitBounds, whenPlaced, cameraRef });
    return null;
  }
  const container = host.document.createElement("div"); host.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(async () => root.render(framed === null ? <Builder /> : <MapOpeningProvider framed={framed}><Builder /></MapOpeningProvider>));
  await settle();
  return { fits, server, reload: async () => { act(() => reload()); await settle(); } };
}

describe("the builder's loads", () => {
  it.each([["no word from the page", null], ["the page saying it has one", false]] as const)("opens a map with data at its saved view, with %s", async (_, framed) => {
    expect((await openBuilder(framed, ["a"])).fits).toEqual([]);
  });

  it("frames the data on opening when the map has no view of its own", async () => {
    const builder = await openBuilder(true, ["a", "b"]);
    expect(builder.fits).toEqual([[[10, 50], [12, 51]]]);
    // That is the page's opening. What a layer brings later is not.
    builder.server.layers = ["a", "b", "c"];
    await builder.reload();
    expect(builder.fits.map(isOpeningFrame)).toEqual([true, false]);
  });

  it("leaves a map that a person has moved before its data was there, and frames what they add to it", async () => {
    const builder = await openBuilder(true, ["a"], true);
    expect(builder.fits).toEqual([]);
    builder.server.layers = ["a", "b"];
    await builder.reload();
    expect(builder.fits).toEqual([[[10, 50], [12, 51]]]);
  });

  it("leaves the camera on a reload that adds nothing, and frames one that brings a layer", async () => {
    const builder = await openBuilder(false, ["a"]);
    await builder.reload();
    builder.server.layers = [];
    await builder.reload();
    expect(builder.fits).toEqual([]);
    builder.server.layers = ["a", "b"];
    await builder.reload();
    expect(builder.fits).toEqual([[[10, 50], [12, 51]]]);
  });
});

describe("a map whose tiles are still being made as it opens", () => {
  const tiles = (id: string, state: "building" | "ready") => ({ layerId: id, ok: true, mode: "tiled", geojson: null,
    tiles: { state, ...(state === "ready" ? { url: `/api/layers/${id}/tiles/{z}/{x}/{y}`, bounds: id === "a" ? [10, 50, 12, 51] : [20, 40, 22, 41] } : {}) } }) as unknown as LayerRenderData;

  /** The builder with its own answers and poll; `moved` is what the map's camera says. */
  async function open(framed: boolean, moved: () => boolean, layers = ["a"]) {
    vi.useFakeTimers();
    const host = installDomHost();
    vi.stubGlobal("HTMLElement", HostElement);
    const ready = new Set<string>();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).endsWith("/render") ? Response.json(((id) => tiles(id, ready.has(id) ? "ready" : "building"))(String(input).split("/")[3]))
      : String(input) === "/api/maps/m" ? Response.json({ id: "m", name: "Map", viewport: { lng: 0, lat: 20, zoom: 1.3, pitch: 0, bearing: 0 },
        layers: layers.map((id) => ({ id, mapId: "m", name: id, visible: true })), widgets: [], editRevision: "r" }) : Response.json({ canUndo: false, canRedo: false, editRevision: "r" })));
    const fits: (Bounds | null)[] = [];
    let reload = () => {};
    const cameraRef = { current: { moved } as unknown as CameraHandle };
    const setFitBounds = (bounds: Bounds | null | ((previous: Bounds | null) => Bounds | null)) => { if (typeof bounds !== "function") fits.push(bounds); };
    const setSelectedId = () => {}, setMapProjectId = () => {};
    function Builder() {
      const [map, setMap] = useState<MapWithLayers | null>(null);
      const importFocusRef = useRef({ active: false });
      const { rendersRef, replaceRenders, refreshLayer, whenPlaced } = useLayerRenders();
      const mutations = useBuilderMutations({ mapId: "m", map, setMap, rendersRef, replaceRenders, setSelectedId, refreshLayer });
      reload = mutations.reload;
      useBuilderReload({ mapId: "m", mutations, importFocusRef, setMap, setMapProjectId, replaceRenders, setFitBounds, whenPlaced, cameraRef });
      return null;
    }
    const container = host.document.createElement("div"); host.document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    cleanups.push(() => { act(() => root.unmount()); host.uninstall(); vi.useRealTimers(); });
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await act(async () => root.render(<MapOpeningProvider framed={framed}><Builder /></MapOpeningProvider>));
    await wait(3000);
    return { fits, wait, made: (id = "a") => { ready.add(id); }, reload: () => act(async () => reload()) };
  }

  it("is framed once they are there, and once only", async () => {
    const { fits, wait, made } = await open(true, () => false);
    expect(fits, "nothing says yet where the data lies").toEqual([]);
    made();
    await wait(9000);
    expect(fits).toEqual([[[10, 50], [12, 51]]]);
    expect(isOpeningFrame(fits[0]!)).toBe(true);
  });

  it("waits for the last of several, and is framed to all of them", async () => {
    const { fits, wait, made } = await open(true, () => false, ["a", "b"]);
    made("a");
    await wait(9000);
    expect(fits, "one is still being made").toEqual([]);
    made("b");
    await wait(9000);
    expect(fits).toEqual([[[10, 40], [22, 51]]]);
  });

  it("is framed all the same when the map is loaded again meanwhile, while its tiles are made or as they come", async () => {
    for (const early of [true, false]) {
      const { fits, wait, made, reload } = await open(true, () => false);
      if (early) { await reload(); await wait(3000); made(); }
      else { made(); await reload(); }
      await wait(9000);
      expect(fits).toEqual([[[10, 50], [12, 51]]]);
      cleanups.splice(0).forEach((clean) => clean());
    }
  });

  it.each([["where a person has moved it meanwhile", true, true], ["at its saved view when it has one", false, false]] as const)("stays %s", async (_, framed, moved) => {
    const { fits, wait, made } = await open(framed, () => moved);
    made();
    await wait(9000);
    expect(fits).toEqual([]);
  });
});
