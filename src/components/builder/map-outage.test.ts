import { afterEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { HookHarness, hookReact } from "../workflow-canvas/hook-harness";
import { wire } from "../workflow-canvas/fetch-wire";
vi.mock("react", () => hookReact);
import { useBuilderMutations } from "./use-builder-mutations";
import { useWidgetListActions } from "./use-widget-list-actions";
import { useBuilderWidgets } from "./use-builder-widgets";
vi.mock("../server-wait", async original => ({ ...await original<typeof import("../server-wait")>(), pause: async () => {} }));

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals(); });
const note = (text: string): MapWidget => ({ id: text, type: "note", title: "Note", note: text, visible: true, layerId: null, field: null, agg: "count", aggField: null, unit: null, format: null });
function setup() {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  let map = { id: "m", name: "Map", basemap: "dark", layers: [], widgets: [], editRevision: "seen" } as unknown as MapWithLayers;
  const setMap = (next: React.SetStateAction<MapWithLayers | null>) => { map = (typeof next === "function" ? next(map) : next)!; };
  const h = new HookHarness(() => {
    const editor = useBuilderMutations({ mapId: "m", map, setMap, rendersRef: { current: {} }, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
    const widgets = useBuilderWidgets(map, null);
    const actions = useWidgetListActions({ ...editor, ...widgets, map, setMap, setTab() {}, drafts: { show() {}, discard() {} } });
    return { ...editor, ...widgets, add: (text: string) => actions.apply([...map.widgets, note(text)]) };
  });
  cleanups.push(() => h.unmount());
  h.value.applyMapResponse(map, false, Infinity);
  const accept = async (text: string) => {
    h.render().add(text);
    await w.settle();
    const write = w.pending("PATCH", "/api/maps/m")[0];
    write.ok({ ...h.value.serverMapRef.current, ...write.body as object, editRevision: text });
    await h.value.sequence.idle();
    h.render();
  };
  return { w, h, accept, shown: () => map };
}

it.each(["cut", "unavailable", "truncated"] as const)("keeps a card added during an outage while the read of it is %s, and stores it once", async failure => {
  const c = setup();
  await c.accept("first"); await c.accept("accepted");
  c.h.value.add("outage");
  await c.w.settle();
  c.w.pending("PATCH", "/api/maps/m")[0].cut(); await c.w.settle();
  for (let tries = 0; tries < 3; tries++) {
    const read = c.w.pending("GET", "/api/maps/m")[0];
    if (failure === "unavailable") read.refuse(503, "unavailable", "Unavailable");
    else read[failure]();
    await c.w.settle();
    // What the server holds is not known: nothing is sent, nothing is dropped.
    expect(c.w.pending("PATCH", "/api/maps/m")).toHaveLength(0);
    expect(c.h.render().visibleWidgets.map(widget => widget.note)).toEqual(["first", "accepted", "outage"]);
    expect(c.h.value.kept).toBeNull();
  }
  c.w.pending("GET", "/api/maps/m")[0].ok(c.h.value.serverMapRef.current); await c.w.settle();
  const again = c.w.pending("PATCH", "/api/maps/m")[0];
  expect(again.body).toEqual({ widgets: [note("first"), note("accepted"), note("outage")] });
  expect(again.headers.get("X-Edit-Revision")).toBe("accepted");
  again.ok({ ...c.h.value.serverMapRef.current, ...again.body as object, editRevision: "outage" });
  await c.h.value.sequence.idle();
  expect(c.h.render().visibleWidgets.map(widget => widget.note)).toEqual(["first", "accepted", "outage"]);
  expect(c.h.value.serverMapRef.current?.widgets).toHaveLength(3);
  expect(c.h.value.sequence.revision).toBe("outage");
});

it("keeps a later widget and name waiting behind the one that met the outage", async () => {
  const c = setup();
  await c.accept("first"); await c.accept("accepted");
  c.h.value.add("outage"); await c.w.settle();
  c.h.render().add("queued"); c.h.render();
  const rename = c.h.value.patchMap({ name: "Queued name" });
  c.w.pending("PATCH", "/api/maps/m")[0].cut(); await c.w.settle();
  c.w.pending("GET", "/api/maps/m")[0].ok(c.h.value.serverMapRef.current); await c.w.settle();
  expect(c.h.render().visibleWidgets.map(widget => widget.note)).toEqual(["first", "accepted", "outage", "queued"]);
  expect(c.shown().name).toBe("Queued name");
  const turns = [["outage", "accepted"], ["queued", "outage"], ["named", "queued"]];
  for (const [revision, basis] of turns) {
    const writes = c.w.pending("PATCH", "/api/maps/m");
    expect(writes).toHaveLength(1);
    expect(writes[0].headers.get("X-Edit-Revision")).toBe(basis);
    writes[0].ok({ ...c.h.value.serverMapRef.current, ...writes[0].body as object, editRevision: revision });
    await c.w.settle();
  }
  await rename;
  expect(c.h.render().visibleWidgets.map(widget => widget.note)).toEqual(["first", "accepted", "outage", "queued"]);
  expect(c.shown().name).toBe("Queued name");
});

it("keeps a stale refused note and subsequent intent visibly unsaved, and sends nothing more", async () => {
  const c = setup();
  await c.accept("first"); await c.accept("accepted");
  c.h.value.add("outage"); await c.w.settle();
  c.h.render().add("queued");
  c.w.pending("PATCH", "/api/maps/m")[0].refuse(409, "stale_revision", "This item has changed. Reload it before trying again.");
  await c.w.settle();
  c.w.pending("GET", "/api/maps/m")[0].ok({ ...c.h.value.serverMapRef.current, name: "Theirs", editRevision: "foreign" });
  await c.h.value.sequence.idle();
  expect(c.h.render().visibleWidgets.map(widget => widget.note)).toEqual(["first", "accepted", "outage", "queued"]);
  expect(c.h.value.sequence.stale).toBe(true);
  expect(c.h.value.sequence.revision).toBe("accepted");
  expect(c.h.value.serverMapRef.current?.widgets).toHaveLength(2);
  expect(c.w.calls.filter(call => call.method === "PATCH")).toHaveLength(3);
});
