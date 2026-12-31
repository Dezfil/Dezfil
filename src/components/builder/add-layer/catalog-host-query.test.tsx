import { act, useEffect, useRef, useState } from "react";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { closePrivateState, openPrivateState } from "../../auth/private-state";
import { aLayer, aMap } from "../../testing/a-map";
import { mountForm } from "../../testing/field-host";
import { wire } from "../../workflow-canvas/fetch-wire";
import { BuilderPreview } from "../BuilderPreview";
import { NOTHING_UNSAVED } from "../unsaved/marks";
import { useBuilderMutations } from "../use-builder-mutations";
import type { AddLayerCatalog } from "./AddLayerCatalog";
import { CatalogHost } from "./CatalogHost";

/**
 * A layer's source window, open over the builder while the assistant changes
 * that layer: with the builder's own saves behind it, it hears of the new query.
 */
vi.mock("../publish/draft-choices", () => ({ DraftChoicesProvider: ({ children }: { children: unknown }) => children, useDraft: () => ({}) }));
const seen: Parameters<typeof AddLayerCatalog>[0]["request"][] = [];
vi.mock("./AddLayerCatalogPortal", () => ({ AddLayerCatalogPortal: ({ request }: { request: (typeof seen)[number] }) => { seen.push(request); return null; } }));

let page: ReturnType<typeof mountForm>, w: ReturnType<typeof wire>, saves: ReturnType<typeof useBuilderMutations>;
beforeEach(() => {
  page = mountForm();
  Object.assign(window, { location: { pathname: "/maps/map", origin: "http://instance.test" }, history: { state: null, pushState() {}, back() {} } });
  seen.length = 0;
  w = wire();
  vi.stubGlobal("fetch", w.fetch);
});
afterEach(() => { page.unmount(); closePrivateState(); openPrivateState("alice"); vi.unstubAllGlobals(); });

const layer = aLayer({ sql: "SELECT * FROM berths", name: "Berths" });
const stored = aMap({ layers: [layer], editRevision: "r0" } as Partial<MapWithLayers>);
/** As the window was opened, before the assistant's turn ended. */
const catalogRequest = { kind: "edit" as const, layerId: layer.id, layerName: layer.name, sql: layer.sql };

function Builder() {
  const [map, setMap] = useState<MapWithLayers | null>(stored);
  const rendersRef = useRef({});
  const editor = useBuilderMutations({ mapId: stored.id, map, setMap, rendersRef, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
  const { applyMapResponse, sequence } = editor;
  useEffect(() => { saves = editor; });
  useEffect(() => { sequence.accept(stored); applyMapResponse(stored as MapWithLayers & { editRevision: string }, false, Infinity); }, [sequence, applyMapResponse]);
  return (
    <BuilderPreview map={map!} mutations={editor} unsaved={NOTHING_UNSAVED} basemapUrl={null} basemaps={[]}>
      <CatalogHost sources={{ catalogRequest } as unknown as Parameters<typeof CatalogHost>[0]["sources"]} kept={editor.kept} map={map!} projectId={null} />
    </BuilderPreview>
  );
}
const turn = (work: () => unknown = () => {}) => act(async () => { await work(); await setImmediate(); });
const now = () => { const request = seen.at(-1)!; return request.kind === "edit" ? [request.layerName, request.sql] : null; };

it("has the query the assistant gave the layer meanwhile, and not one that is still to be saved", async () => {
  await page.render(<Builder />);
  expect(now()).toEqual(["Berths", "SELECT * FROM berths"]);
  let ended!: Promise<void>;
  await turn(() => { ended = saves.turn(async () => {}); });
  const changed = { ...layer, name: "Long berths", sql: "SELECT * FROM berths WHERE length > 100" };
  await turn(async () => { w.pending("GET", `/api/maps/${stored.id}`)[0].ok({ ...stored, layers: [changed], editRevision: "r1" }); await ended; });
  expect(now()).toEqual([changed.name, changed.sql]);
  // Sent from this window: the layer has it once the server says so.
  await turn(() => { void saves.patchLayer(layer.id, { sql: "SELECT 1" }); });
  expect(now()).toEqual([changed.name, changed.sql]);
  await turn(() => w.pending("PATCH", `/api/layers/${layer.id}`)[0].ok({ ...changed, sql: "SELECT 1", editRevision: "r2" }));
  expect(now()).toEqual([changed.name, "SELECT 1"]);
});
