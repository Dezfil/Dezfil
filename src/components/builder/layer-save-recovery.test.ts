import { afterEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { HookHarness, hookReact } from "../workflow-canvas/hook-harness";
import { wire } from "../workflow-canvas/fetch-wire";
vi.mock("react", () => hookReact);
/** Resolves the wait before a save's next try. */
let resume: (() => void)[] = [];
vi.mock("../server-wait", async original => ({ ...await original<typeof import("../server-wait")>(), pause: () => new Promise<void>(done => { resume.push(done); }) }));
import { useBuilderMutations } from "./use-builder-mutations";
import { useStyleAppearanceCommit } from "./use-style-appearance-commit";

const cleanups: (() => void)[] = [];
afterEach(() => { resume = []; cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals(); });
function setup() {
  const w = wire();
  const initial = { id: "m", name: "Map", editRevision: "seen", layers: [
    { id: "a", style: { opacity: 0.8 } }, { id: "b", style: { opacity: 1 } },
  ] } as unknown as MapWithLayers & { editRevision: string };
  let map = initial;
  let recovered: (MapWithLayers & { editRevision: string }) | null = initial;
  const fetch = vi.fn((...args: Parameters<typeof globalThis.fetch>) => {
    if (String(args[0]) === "/api/maps/m" && (!args[1]?.method || args[1].method === "GET")) {
      return recovered ? Promise.resolve(Response.json(recovered)) : Promise.reject(new Error("Offline"));
    }
    return w.fetch(...args);
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  const clearAppearanceDraft = vi.fn();
  const h = new HookHarness(() => {
    const editor = useBuilderMutations({ mapId: "m", map, setMap: next => { map = (typeof next === "function" ? next(map) : next)! as typeof initial; }, rendersRef: { current: {} }, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
    return { ...editor, commit: useStyleAppearanceCommit({ ...editor, appearancePreviewVersionRef: { current: { a: 1, b: 1 } }, clearAppearanceDraft }) };
  });
  cleanups.push(() => h.unmount());
  h.value.applyMapResponse(initial, false, Infinity);
  return { h, w, fetch, initial, clearAppearanceDraft, read: (value: typeof recovered) => { recovered = value; }, opacity: (id: string) => String(map.layers.find(layer => layer.id === id)!.style.opacity),
    style: (id: string) => map.layers.find(layer => layer.id === id)!.style, map: () => map };
}

it("sends a lost layer edit again, before another layer's edit made meanwhile", async () => {
  const c = setup();
  const lost = c.h.value.commit("b", { opacity: 0.6 });
  c.w.pending("PATCH", "/api/layers/b")[0].cut();
  const other = c.h.value.commit("a", { opacity: 0.75 });
  await c.w.settle();
  expect(c.w.pending("PATCH", "/api/layers/a")).toHaveLength(0);
  expect([c.opacity("a"), c.opacity("b")]).toEqual(["0.75", "0.6"]);
  const again = c.w.pending("PATCH", "/api/layers/b")[0];
  expect(again.headers.get("X-Edit-Revision")).toBe("seen");
  expect(again.body).toEqual({ style: { opacity: 0.6 } });
  again.ok({ ...c.initial.layers[1], style: { opacity: 0.6 }, editRevision: "again" });
  expect(await lost).toBe(true); await c.w.settle();
  const save = c.w.pending("PATCH", "/api/layers/a")[0];
  expect(save.headers.get("X-Edit-Revision")).toBe("again");
  save.ok({ ...c.initial.layers[0], style: { opacity: 0.75 }, editRevision: "other" });
  expect(await other).toBe(true);
  expect([c.opacity("a"), c.opacity("b")]).toEqual(["0.75", "0.6"]);
  expect(c.h.render().failures).toEqual({});
  expect(c.h.value.drafts.hasLayer("b")).toBe(false);
});

it("keeps a later edit of the layer drawn while the lost one goes out again", async () => {
  const c = setup();
  const lost = c.h.value.commit("b", { opacity: 0.6 });
  const queued = c.h.value.commit("b", { opacity: 0.4 });
  c.w.pending("PATCH", "/api/layers/b")[0].cut(); await c.w.settle();
  expect(c.opacity("b")).toBe("0.4");
  expect(c.h.value.authoritativeLayersRef.current.b.style.opacity).toBe(1);
  c.w.pending("PATCH", "/api/layers/b")[0].ok({ ...c.initial.layers[1], style: { opacity: 0.6 }, editRevision: "again" });
  expect(await lost).toBe(true); await c.w.settle();
  expect(c.opacity("b")).toBe("0.4");
  const save = c.w.pending("PATCH", "/api/layers/b")[0];
  expect(save.body).toEqual({ style: { opacity: 0.4 } });
  expect(save.headers.get("X-Edit-Revision")).toBe("again");
  save.ok({ ...c.initial.layers[1], style: { opacity: 0.4 }, editRevision: "queued" });
  expect(await queued).toBe(true);
});

it.each(["cut", "truncated", "bodyFailure"] as const)("reconciles a %s accepted layer response before the next layer writes", async failure => {
  const c = setup();
  c.read({ ...c.initial, editRevision: "accepted", layers: [c.initial.layers[0], { ...c.initial.layers[1], style: { ...c.initial.layers[1].style, opacity: 0.6 } }] });
  const lost = c.h.value.commit("b", { opacity: 0.6 });
  const queued = c.h.value.commit("a", { opacity: 0.75 });
  c.w.pending("PATCH", "/api/layers/b")[0][failure]();
  await lost; await c.w.settle();
  const save = c.w.pending("PATCH", "/api/layers/a")[0];
  expect(save.headers.get("X-Edit-Revision")).toBe("accepted");
  expect(c.opacity("b")).toBe("0.6");
  expect(c.h.value.drafts.hasLayer("b")).toBe(false);
  expect(c.w.calls.filter(call => call.path === "/api/layers/b")).toHaveLength(1);
  save.ok({ ...c.initial.layers[0], style: { opacity: 0.75 }, editRevision: "queued" });
  await queued;
  expect(await lost).toBe(true);
  expect(c.h.render().failures["layer:b"]).toBeUndefined();
});

it("never writes a layer edit over another change found after a lost answer", async () => {
  const c = setup();
  c.read({ ...c.initial, name: "Elsewhere", editRevision: "foreign", layers: [c.initial.layers[0], { ...c.initial.layers[1], style: { ...c.initial.layers[1].style, opacity: 0.6 } }] });
  const lost = c.h.value.commit("b", { opacity: 0.6 });
  c.w.pending("PATCH", "/api/layers/b")[0].cut(); await c.w.settle();
  const again = c.w.pending("PATCH", "/api/layers/b")[0];
  expect(again.headers.get("X-Edit-Revision")).toBe("seen");
  again.refuse(409, "stale_revision", "This item has changed. Reload it before trying again.");
  await lost;
  expect(c.h.value.sequence.stale).toBe(true);
  expect(c.opacity("b")).toBe("0.6");
  expect(c.h.value.drafts.hasLayer("b")).toBe(true);
  expect(c.h.value.sequence.revision).toBe("seen");
});

it("keeps a layer edit drawn and unsaved while nothing answers, and reads before it sends again", async () => {
  const c = setup();
  c.read(null);
  const lost = c.h.value.commit("b", { opacity: 0.6 });
  c.w.pending("PATCH", "/api/layers/b")[0].cut(); await c.w.settle();
  const reads = () => c.fetch.mock.calls.filter(([path]) => path === "/api/maps/m").length;
  const sent = () => c.w.calls.filter(call => call.method === "PATCH").length;
  for (let tries = 1; tries <= 3; tries++) {
    expect([reads(), sent(), resume.length]).toEqual([tries, 1, 1]);
    expect(c.opacity("b")).toBe("0.6");
    expect(c.h.value.drafts.hasLayer("b")).toBe(true);
    expect(c.h.value.sequence.saves.snapshot().since).not.toBeNull();
    resume.pop()!(); await c.w.settle();
  }
  c.read(c.initial); resume.pop()!(); await c.w.settle();
  c.w.pending("PATCH", "/api/layers/b")[0].ok({ ...c.initial.layers[1], style: { opacity: 0.6 }, editRevision: "stored" });
  expect(await lost).toBe(true);
  expect(c.h.value.drafts.hasLayer("b")).toBe(false);
});

it("keeps the layer draft after a stale refusal, once a read shows another change", async () => {
  const c = setup();
  c.read({ ...c.initial, name: "Elsewhere", editRevision: "foreign" });
  const refused = c.h.value.commit("b", { opacity: 0.6 });
  c.w.pending("PATCH", "/api/layers/b")[0].refuse(409, "stale_revision", "This item has changed. Reload it before trying again.");
  await refused;
  expect(c.opacity("b")).toBe("0.6");
  expect(c.h.value.drafts.hasLayer("b")).toBe(true);
  expect(c.h.value.sequence.revision).toBe("seen");
  expect(c.fetch.mock.calls.filter(([path]) => path === "/api/maps/m")).toHaveLength(1);
});

it("keeps a refused layer edit drawn, and stores a later gesture without it", async () => {
  const c = setup();
  const refused = c.h.value.commit("b", { opacity: 0.6 });
  // Made while the refused edit is in flight, over the drawn 0.6.
  const later = c.h.value.commit("b", { pointRadius: 4 });
  const other = c.h.value.commit("a", { opacity: 0.75 });
  c.w.pending("PATCH", "/api/layers/b")[0].refuse(400, "invalid_request", "The layer style could not be stored.");
  expect(await refused).toBe(false);
  await c.w.settle();
  expect(c.opacity("b")).toBe("0.6");
  expect(c.style("b").pointRadius).toBe(4);
  expect(c.opacity("a")).toBe("0.75");
  expect(c.h.render().kept?.lanes).toMatchObject([{ lane: "layer:b", reason: "The layer style could not be stored." }]);
  const next = c.w.pending("PATCH", "/api/layers/b")[0];
  expect(next.body).toEqual({ style: { opacity: 1, pointRadius: 4 } });
  expect(next.headers.get("X-Edit-Revision")).toBe("seen");
  next.ok({ ...c.initial.layers[1], style: { opacity: 1, pointRadius: 4 }, editRevision: "radius" });
  expect(await later).toBe(true);
  await c.w.settle();
  c.w.pending("PATCH", "/api/layers/a")[0].ok({ ...c.initial.layers[0], style: { opacity: 0.75 }, editRevision: "other" });
  expect(await other).toBe(true);
  // The answers are under what the map shows; what was refused stands over them.
  expect([c.opacity("b"), c.style("b").pointRadius, c.opacity("a")]).toEqual(["0.6", 4, "0.75"]);
  c.h.render(); c.h.value.dismissKept("layer:b");
  expect([c.opacity("b"), c.style("b").pointRadius]).toEqual(["1", 4]);
  expect(c.h.value.drafts.hasLayer("b")).toBe(false);
});

it("keeps a refused widget with the edit made of it since, which sends nothing, while an unrelated queued change is stored", async () => {
  const c = setup();
  const note = (id: string, text: string) => ({ id, type: "note", title: "Note", note: text, visible: true, layerId: null, field: null, agg: "count", aggField: null, unit: null, format: null });
  c.h.value.applyMapResponse({ ...c.initial, widgets: [note("kept", "kept")] } as unknown as MapWithLayers, false, Infinity);
  c.h.render();
  const refused = c.h.value.patchMap({ widgets: [note("kept", "kept"), note("added", "first")] });
  c.h.render();
  // An edit of the added note, built on the refused write, and a rename.
  const edited = c.h.value.patchMap({ widgets: [note("kept", "kept"), note("added", "second")] });
  c.h.render();
  const renamed = c.h.value.patchMap({ name: "Renamed" });
  c.h.render();
  expect(c.map().widgets.map(w => (w as { note: string }).note)).toEqual(["kept", "second"]);
  c.w.pending("PATCH", "/api/maps/m")[0].refuse(400, "invalid_request", "widgets[1] is not a widget this map can hold.");
  expect(await refused).toBe(false);
  await c.w.settle();
  // The server has no such note to edit: the edit changes what is kept.
  expect(await edited).toBe(true);
  const notes = () => c.map().widgets.map(w => (w as { note: string }).note);
  expect([notes(), c.map().name]).toEqual([["kept", "second"], "Renamed"]);
  expect(c.h.render().kept?.lanes).toMatchObject([{ lane: "map", count: 1, reason: "widgets[1] is not a widget this map can hold." }]);
  const next = c.w.pending("PATCH", "/api/maps/m");
  expect(next.map(call => call.body)).toEqual([{ name: "Renamed" }]);
  next[0].ok({ ...c.initial, name: "Renamed", widgets: [note("kept", "kept")], editRevision: "renamed" });
  expect(await renamed).toBe(true);
  expect([notes(), c.map().name]).toEqual([["kept", "second"], "Renamed"]);
  // Sent again it is the note as it was last written.
  c.h.render(); const again = c.h.value.drafts.again("map"); await c.w.settle();
  expect(c.w.pending("PATCH", "/api/maps/m")[0].body).toEqual({ widgets: [note("kept", "kept"), note("added", "second")] });
  c.w.pending("PATCH", "/api/maps/m")[0].ok({ ...c.initial, name: "Renamed", widgets: [note("kept", "kept"), note("added", "second")], editRevision: "noted" });
  await again;
  expect([notes(), c.h.render().kept]).toEqual([["kept", "second"], null]);
});
