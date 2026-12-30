import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { installDomHost } from "@/components/testing/dom-host";
import { tablePictureDefinition, type TableShapes } from "@/lib/table-pictures/drawing";

/** The page a table's picture is taken of, over a stand-in for MapLibre whose
 * style arrives when a case says so. */
const STYLES = { light: "https://maps.example/positron", dark: "https://maps.example/dark" };
const maps = vi.hoisted(() => [] as unknown[]);
interface StandIn {
  options: Record<string, unknown>; sources: Map<string, { data: unknown }>; layers: string[]; paint: Record<string, Record<string, unknown>>; removed: boolean; settled: boolean;
  fire(name: string, event?: unknown): void;
}
vi.mock("@/lib/maplibre", async (original) => ({ ...await original<object>(), Map: class {
  sources = new Map<string, unknown>(); layers: string[] = []; paint: Record<string, unknown> = {}; handlers = new Map<string, ((event: unknown) => void)[]>(); removed = false; settled = false;
  constructor(readonly options: object) { maps.push(this); }
  on(name: string, listener: (event: unknown) => void) { this.handlers.set(name, [...this.handlers.get(name) ?? [], listener]); }
  once() {} off() {} triggerRepaint() {} setStyle() {}
  fire(name: string, event: unknown = {}) { this.handlers.get(name)?.forEach((listener) => listener(event)); }
  addSource(id: string, source: unknown) { this.sources.set(id, source); }
  addLayer({ id, paint }: { id: string; paint: unknown }) { this.layers.push(id); this.paint[id] = paint; }
  loaded() { return this.settled; } areTilesLoaded() { return this.settled; } isMoving() { return false; }
  remove() { this.removed = true; }
} }));

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach((cleanup) => cleanup()); maps.length = 0; });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));
const shapes: TableShapes = { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [13, 52] }, properties: {} }] };

async function open(theme: "light" | "dark" | null, basemaps: { light: string | null; dark: string | null } = STYLES) {
  const host = installDomHost();
  if (theme) Object.assign(window, { __DEZFIL_EXPORT_DEFINITION__: tablePictureDefinition(shapes, theme), __DEZFIL_PICTURE_SHAPES__: shapes });
  const { TablePictureView } = await import("./TablePictureView");
  const root = createRoot(host.document.body as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  await act(async () => root.render(<TablePictureView tableId="a-table" basemaps={basemaps} />));
  await settle();
  const page = host.document.querySelectorAll("[data-export-root]")[0];
  return { host, map: maps.at(-1) as StandIn | undefined, says: () => Object.fromEntries(["ready", "failed", "state"].map((word) => [word, page.getAttribute(`data-export-${word}`)])) };
}

it.each(["light", "dark"] as const)("draws the shapes on the %s style and says so once all is drawn", async (theme) => {
  const { map, says, host } = await open(theme);
  expect(map!.options).toMatchObject({ style: STYLES[theme], zoom: 13, interactive: false, attributionControl: false });
  expect(host.document.documentElement.getAttribute("data-theme") ?? host.document.documentElement.dataset.theme ?? "light").toBe(theme);
  expect(says()).toEqual({ ready: null, failed: null, state: null });
  map!.settled = true; act(() => map!.fire("idle"));
  // The map is quiet, but nothing of the table is on it yet.
  expect(says().ready).toBeNull();
  act(() => { map!.fire("style.load"); map!.fire("idle"); });
  expect(map!.sources.get("table")!.data).toEqual(shapes);
  expect(map!.layers).toEqual(["table-fill", "table-line", "table-circle"]);
  // One point alone is drawn large enough to be found on a card.
  expect(map!.paint["table-circle"]["circle-radius"]).toBe(9);
  expect(says()).toEqual({ ready: "true", failed: null, state: JSON.stringify({ table: "a-table", style: STYLES[theme], shapes: 1 }) });
});

it("says that it failed when the basemap does not answer, and never that it is ready", async () => {
  const { map, says } = await open("light");
  act(() => map!.fire("error", { error: { message: "Failed to fetch", url: STYLES.light } }));
  expect(says()).toEqual({ ready: null, failed: "The basemap could not be loaded.", state: null });
  // The plain background the previews fall back to is no picture.
  map!.settled = true;
  act(() => { map!.fire("style.load"); map!.fire("idle"); });
  expect(says().ready).toBeNull();
});

it("draws nothing for whoever opens it without being handed any shapes, or without a basemap", async () => {
  for (const [theme, basemaps] of [[null, STYLES], ["light", { light: null, dark: null }]] as const) {
    const { map, says } = await open(theme, basemaps);
    expect(map).toBeUndefined();
    expect(says().failed).toBeTruthy();
    cleanups.splice(0).forEach((cleanup) => cleanup());
  }
});
