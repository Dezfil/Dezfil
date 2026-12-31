import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { DocumentEditorContext, type DocumentEditorPort } from "../../document-editor-context";
import { DocumentSequence } from "../../document-sequence";
import { aLayer } from "../../testing/a-map";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { useLayerFields } from "./use-layer-fields";
import { useStatsSource } from "./use-stats-source";

/** A query, a filter or a kind of layer the server refused is on the page and
 * will not come to be stored by itself: what the panel reads of the layer's
 * data goes on, for the layer as it is stored. */

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement;
beforeEach(() => {
  host = installDomHost();
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ fields: [{ name: "n" }] })));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

function Panel({ layer }: { layer: Layer }) {
  const fields = useLayerFields(layer), { source, settled } = useStatsSource(layer);
  return <output data-fields={fields ? "read" : "none"} data-settled={String(settled)}>{source}</output>;
}
const sequence = new DocumentSequence("map"), stored = aLayer();
const draw = async (layer: Layer, port: Pick<DocumentEditorPort, "settledLayer" | "keepsLayer">) => {
  await act(async () => root.render(<DocumentEditorContext.Provider value={{ sequence, request: fetch, turn: async () => {}, ...port }}><Panel layer={layer} /></DocumentEditorContext.Provider>));
  const shown = page.querySelector("output")!;
  return [shown.getAttribute("data-fields"), shown.getAttribute("data-settled"), shown.textContent];
};

it.each([
  ["query", { sql: "SELECT 1" }],
  ["kind", { viz: { type: "hexbin", cellKm: 1, aggregate: { fn: "count" } } }],
  ["filter", { filters: [{ field: "n", kind: "range", min: 1, max: null }] }],
])("goes on reading beside a refused %s, and waits for one on its way", async (_name, change) => {
  const changed = aLayer(change as Partial<Layer>), source = (await draw(stored, { settledLayer: () => stored, keepsLayer: () => false }))[2];
  expect((await draw(changed, { settledLayer: () => null, keepsLayer: () => false }))[1]).toBe("false");
  expect(await draw(changed, { settledLayer: () => stored, keepsLayer: () => true })).toEqual(["read", "true", source]);
});

it("keeps a layer's choices to be read once the map takes no more changes, and reads those of a layer opened since", async () => {
  const waiting = new DocumentSequence("map"), other = aLayer({ id: "other", sql: "SELECT 2" });
  const on = async (layer: Layer, port: Pick<DocumentEditorPort, "settledLayer" | "keepsLayer">) => {
    await act(async () => root.render(<DocumentEditorContext.Provider value={{ sequence: waiting, request: fetch, turn: async () => {}, ...port }}><Panel layer={layer} /></DocumentEditorContext.Provider>));
    await act(async () => {});
    const shown = page.querySelector("output")!;
    return [shown.getAttribute("data-fields"), shown.getAttribute("data-settled"), shown.textContent];
  };
  const before = await on(stored, { settledLayer: () => stored, keepsLayer: () => false });
  expect(before.slice(0, 2)).toEqual(["read", "true"]);
  waiting.halt();
  // The refused change stands on the page and will never settle.
  expect(await on(aLayer({ filters: [{ field: "n", kind: "range", min: 1, max: null }] } as Partial<Layer>), { settledLayer: () => null, keepsLayer: () => false })).toEqual(before);
  expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  expect((await on(other, { settledLayer: () => null, keepsLayer: () => false }))[0]).toBe("read");
  expect(vi.mocked(fetch).mock.calls.at(-1)).toEqual(["/api/layers/other/fields"]);
});
