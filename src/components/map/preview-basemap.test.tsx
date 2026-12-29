import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreviewBasemaps } from "@/lib/basemap";
import { installDomHost } from "../testing/dom-host";
import { emptyStyle } from "./use-basemap-style";

/**
 * The two maps every preview is drawn by, over a renderer that stands in for
 * MapLibre: a style address is only asked for, and the map loads when a
 * style has. What each asks for is the workspace's to say, and a style that
 * cannot be loaded gives way to the plain background, on which the data
 * draws and an area is reported all the same.
 */
const LIGHT = "https://maps.example/styles/positron", DARK = "https://maps.example/styles/dark";
const PLAIN = { light: emptyStyle("#e9ecef"), dark: emptyStyle("#0b0e14") };

const maps = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/maplibre", async (original) => {
  const handler = () => ({ enable() {}, disable() {} });
  class StandIn {
    styles: unknown[] = [];
    sources = new Map<string, unknown>();
    handlers = new Map<string, ((event: unknown) => void)[]>();
    loaded = false;
    removed = false;
    doubleClickZoom = handler();
    dragPan = handler();
    constructor(readonly options: { style: unknown; container: { querySelectorAll(selector: string): unknown[] } }) {
      maps.push(this);
      this.setStyle(options.style);
    }
    on(name: string, listener: (event: unknown) => void) { this.handlers.set(name, [...this.handlers.get(name) ?? [], listener]); }
    off() {}
    fire(name: string, event: unknown = {}) { this.handlers.get(name)?.forEach((listener) => listener(event)); }
    /** An address loads when `arrive` says so; a style given whole, at once. */
    setStyle(style: unknown) {
      this.styles.push(style); this.sources.clear();
      if (typeof style !== "string") queueMicrotask(() => this.arrive());
    }
    arrive() {
      if (this.removed) return;
      this.fire("style.load"); this.fire("styledata");
      if (!this.loaded) { this.loaded = true; this.fire("load"); }
    }
    /** The style's host does not answer, or answers that it has no such style. */
    refuse(message = "Failed to fetch") { this.fire("error", { error: { message, url: this.styles.at(-1) } }); }
    isStyleLoaded() { return true; }
    getSource(id: string) { return this.sources.get(id); }
    addSource(id: string, source: object) { this.sources.set(id, { ...source, setData() {} }); }
    addLayer() {} getLayer() { return undefined; } fitBounds() {} resize() {}
    getContainer() { return this.options.container; }
    getCanvas() { return { style: {} }; }
    getBounds() { return { getWest: () => 1, getSouth: () => 2, getEast: () => 3, getNorth: () => 4 }; }
    getCenter() { return { lng: 0, lat: 0 }; }
    getZoom() { return 1; }
    project() { return { x: 0, y: 0 }; }
    unproject() { return { lng: 0, lat: 0 }; }
    remove() { this.removed = true; }
  }
  return { ...await original<object>(), Map: StandIn };
});

interface StandIn { styles: unknown[]; sources: Map<string, unknown>; arrive(): void; fire(name: string, event: unknown): void; refuse(message?: string): void }
const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach((cleanup) => cleanup()); maps.length = 0; vi.unstubAllGlobals(); });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));

/** A preview of each kind in the workspace's shell, or outside it. */
async function open(kind: "features" | "area", basemaps: PreviewBasemaps | null) {
  const host = installDomHost();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // The theme is an attribute of the document that the app watches.
  const watchers: (() => void)[] = [];
  vi.stubGlobal("MutationObserver", class { constructor(changed: () => void) { watchers.push(changed); } observe() {} disconnect() {} });
  const { ThemeProvider, useTheme } = await import("../theme");
  const { PreviewBasemapProvider } = await import("./preview-basemap");
  const { FeaturePreviewMap } = await import("./FeaturePreviewMap");
  const { MiniMap } = await import("../MiniMap");
  const shapes: unknown[] = [];
  const onShape = (shape: unknown) => { shapes.push(shape); };
  let flip = () => {};
  const Flip = () => { const { toggle } = useTheme() as unknown as { toggle: () => void }; flip = toggle; return null; };
  const point = { type: "Point" as const, coordinates: [1, 2] };
  const map = kind === "features" ? <FeaturePreviewMap geojson={point} /> : <MiniMap mode="view" onShape={onShape} start={null} limitKm2={null} />;
  const root = createRoot(host.document.body as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  await act(async () => root.render(
    <ThemeProvider><Flip />{basemaps ? <PreviewBasemapProvider basemaps={basemaps}>{map}</PreviewBasemapProvider> : map}</ThemeProvider>));
  await settle();
  const landed = () => host.document.querySelectorAll("[data-preview-map]")[0]?.getAttribute("data-features-landed") ?? host.document.querySelectorAll("[data-preview-map]")[0]?.dataset.featuresLanded;
  return {
    map: () => maps.at(-1) as StandIn,
    asked: () => (maps as StandIn[]).flatMap((entry) => entry.styles),
    /** Whether what the preview is for is there: its features, or its area. */
    works: () => (kind === "features" ? Number(landed() ?? 0) > 0 && (maps.at(-1) as StandIn).sources.has("table")
      : shapes.some((shape) => shape !== null)),
    flip: async () => { await act(async () => { flip(); watchers.forEach((changed) => changed()); }); await settle(); },
    settle,
  };
}

describe.each(["features", "area"] as const)("a preview map that shows %s", (kind) => {
  it("draws on the workspace's style for the theme, and on the other after a flip", async () => {
    const preview = await open(kind, { light: LIGHT, dark: DARK });
    expect(preview.asked()).toEqual([LIGHT]);
    expect(preview.works()).toBe(false);
    preview.map().arrive(); await preview.settle();
    expect(preview.works()).toBe(true);
    await preview.flip();
    expect(preview.asked()).toEqual([LIGHT, DARK]);
  });

  it.each([["whose host does not answer", "Failed to fetch"], ["its host does not have", "Not Found (404)"]])(
    "stands on the plain background for a style %s, and still works", async (_, message) => {
      const preview = await open(kind, { light: LIGHT, dark: DARK });
      preview.map().refuse(message); await preview.settle();
      expect(preview.asked()).toEqual([LIGHT, PLAIN.light]);
      expect(preview.works()).toBe(true);
      // The other theme's style is asked for in its own right.
      await preview.flip();
      expect(preview.asked()).toEqual([LIGHT, PLAIN.light, DARK]);
      preview.map().refuse(message); await preview.settle();
      expect(preview.asked()).toEqual([LIGHT, PLAIN.light, DARK, PLAIN.dark]);
      expect(preview.works()).toBe(true);
    });

  it.each([["the workspace has no style for it", { light: null, dark: null }], ["it is outside the workspace", null]])(
    "stands on the plain background in either theme while %s, and asks no host", async (_, basemaps) => {
      const preview = await open(kind, basemaps);
      expect(preview.asked()).toEqual([PLAIN.light]);
      expect(preview.works()).toBe(true);
      await preview.flip();
      expect(preview.asked()).toEqual([PLAIN.light, PLAIN.dark]);
      expect(preview.works()).toBe(true);
    });

  it("keeps its style when a source of it does not load, before the style itself has or after", async () => {
    const preview = await open(kind, { light: LIGHT, dark: DARK });
    preview.map().fire("error", { sourceId: "openmaptiles", error: { message: "Unexpected end of input" } });
    preview.map().arrive();
    preview.map().fire("error", { sourceId: "openmaptiles", error: { message: "Failed to fetch", url: "https://maps.example/planet/1/0/0.pbf" } });
    await preview.settle();
    expect(preview.asked()).toEqual([LIGHT]);
  });
});
