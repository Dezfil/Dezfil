import { afterEach, expect, it, vi } from "vitest";
import { HookHarness, hookReact } from "../../workflow-canvas/hook-harness";
import { wire } from "../../workflow-canvas/fetch-wire";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { aLayer, aMap } from "../../testing/a-map";
vi.mock("react", () => hookReact);
vi.mock("../../sharing/signed-in", () => ({ useSignedInSqlName: () => "lena" }));
import { useBuilderLayerActions } from "../use-builder-layer-actions";
import { useBuilderMutations, useBuilderReload } from "../use-builder-mutations";
import { mapChanges, stillHere } from "./map-changes";

/**
 * What the server refuses, or breaks over, stays on the page until it is
 * stored, replaced or taken back, and everything else goes on around it. The
 * server is a map here: it stores what it is sent, unless a test has it break.
 */

const ends: (() => void)[] = [];
afterEach(() => { ends.splice(0).forEach((end) => end()); vi.unstubAllGlobals(); });

const note = (id: string, text: string) => ({ id, type: "note", title: "Note", note: text, visible: true, layerId: null, field: null, agg: "count", aggField: null, unit: null, format: null }) as unknown as MapWidget;

type Way = "breaks before" | "refuses" | "breaks after";
function builder(over: Partial<MapWithLayers> = {}) {
  let stored = { ...aMap({ layers: [aLayer(), aLayer({ id: "gaps", name: "Lane gaps", ordinal: 1 })], ...over }), editRevision: "r0" } as MapWithLayers & { editRevision: string };
  let map: MapWithLayers = stored, revision = 0;
  /** How the next saves go wrong, one each; then they go well. */
  let wrong: Way[] = [];
  const undone: (typeof stored)[] = [], writes: { path: string; body: Record<string, unknown> }[] = [];
  const put = (next: MapWithLayers) => { undone.push(stored); stored = { ...next, editRevision: `r${++revision}` } as typeof stored; };
  const fail = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });
  /** While set, saves wait for it. */
  let gate: Promise<void> | null = null;
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input), method = init.method ?? "GET";
    if (path.endsWith("/history")) return Response.json({ canUndo: undone.length > 0, canRedo: false, editRevision: stored.editRevision, undoTarget: { eligible: true, reason: null, steps: [] } });
    if (path.endsWith("/undo")) { stored = { ...undone.pop()!, editRevision: `r${++revision}` }; return Response.json({ ...stored, history: { canUndo: undone.length > 0, canRedo: true, editRevision: stored.editRevision } }); }
    if (method === "GET") return Response.json(stored);
    if (gate) await gate;
    if (new Headers(init.headers).get("X-Edit-Revision") !== stored.editRevision) return fail(409, "stale_revision", "This item has changed. Reload it before trying again.");
    const layerId = /layers\/(\w+)$/.exec(path)?.[1];
    if (method === "DELETE") { put({ ...stored, layers: stored.layers.filter((l) => l.id !== layerId) }); return Response.json({ editRevision: stored.editRevision }); }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    writes.push({ path: layerId ?? "map", body });
    const way = wrong.shift();
    if (way === "breaks before") return fail(500, "internal", "boom");
    if (way === "refuses") return fail(400, "invalid_request", "That is not possible.");
    const { layerOrder, ...fields } = body;
    if (layerId) put({ ...stored, layers: stored.layers.map((l) => (l.id === layerId ? { ...l, ...fields } : l)) });
    else put({ ...stored, ...fields, layers: layerOrder ? (layerOrder as string[]).map((id, ordinal) => ({ ...stored.layers.find((l) => l.id === id)!, ordinal })) : stored.layers });
    if (way === "breaks after") return fail(500, "internal", "boom");
    return Response.json(layerId ? { ...stored.layers.find((l) => l.id === layerId)!, editRevision: stored.editRevision } : stored);
  });
  const setMap = (next: MapWithLayers | null | ((now: MapWithLayers | null) => MapWithLayers | null)) => { map = (typeof next === "function" ? next(map) : next)!; };
  // One of each for the page's life, as the page's own hooks give them: the
  // map is read again when these change.
  const quiet = { rendersRef: { current: {} }, replaceRenders: async () => null, refreshLayer: async () => {}, none: () => {}, importFocusRef: { current: { active: false } }, cameraRef: { current: null } };
  const h = new HookHarness(() => {
    const mutations = useBuilderMutations({ mapId: "map", map, setMap, rendersRef: quiet.rendersRef, replaceRenders: quiet.replaceRenders, setSelectedId: quiet.none, refreshLayer: quiet.refreshLayer });
    const acts = useBuilderLayerActions({ mutations, draw: { sketchTableFor: () => null } as never, mapId: "map", selectedId: null, setSelectedId: quiet.none, setMap, removeRender: quiet.none, refreshLayer: quiet.refreshLayer });
    useBuilderReload({ mapId: "map", mutations, importFocusRef: quiet.importFocusRef, setMap, setMapProjectId: quiet.none, replaceRenders: quiet.replaceRenders, setFitBounds: quiet.none, whenPlaced: quiet.none, cameraRef: quiet.cameraRef });
    return { ...mutations, ...acts };
  });
  ends.push(() => h.unmount());
  const settle = async () => { for (let i = 0; i < 4; i++) { h.render(); await h.value.sequence.idle(); await wire().settle(); } h.render(); };
  const layer = (id = "collisions") => map.layers.find((l) => l.id === id)!;
  const page = {
    h, settle, writes, layer,
    map: () => map,
    stored: () => stored,
    wrong: (...ways: Way[]) => { wrong = ways; },
    hold: () => { let open!: () => void; gate = new Promise((done) => { open = done; }); return () => { gate = null; open(); }; },
    /** Saved by somebody else, or by the same person in another way. */
    elsewhere: (next: Partial<MapWithLayers>, by?: "jonas" | "lena") => put({ ...stored, ...next, ...(by ? { lastChangedAt: `2026-01-01T00:00:0${revision}Z`, lastChangedBy: { name: by, sqlName: by } } : {}) } as MapWithLayers),
    /** The same with one layer changed. */
    layerElsewhere: (id: string, patch: Partial<Layer>, by?: "jonas" | "lena") => page.elsewhere({ layers: stored.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) }, by),
    edit: async (id: string, patch: Record<string, unknown>) => { h.render(); void h.value.patchLayer(id, patch); await settle(); },
    editMap: async (patch: Record<string, unknown>) => { h.render(); void h.value.patchMap(patch); await settle(); },
    /** The cards, as they stand: whose, why, and what of it is still here. */
    cards: () => {
      const kept = h.render().kept;
      return (kept?.lanes ?? []).map((lane) => [lane.lane, lane.reason, stillHere(mapChanges({ saved: kept!.saved, held: kept!.held, typed: {}, open: null }).filter((c) => c.layerId === lane.layerId))]);
    },
    again: async (lane: "map" | `layer:${string}`) => { h.render(); const sent = h.value.drafts.again(lane); await settle(); await sent; h.render(); },
    dismiss: async (lane: "map" | `layer:${string}`) => { h.render(); h.value.dismissKept(lane); await settle(); },
    /** Under what is kept, the page has the layers as they are stored. */
    agrees: () => expect(h.value.serverMapRef.current!.layers.map((l) => ({ ...l, editRevision: undefined }))).toEqual(stored.layers.map((l) => ({ ...l, editRevision: undefined }))),
  };
  return page;
}
type Page = ReturnType<typeof builder>;

const style = (over: Partial<Layer["style"]>) => ({ style: { ...aLayer().style, ...over } });
const LAYER: [string, Record<string, unknown>, string][] = [
  ["style", style({ opacity: 0.4 }), "Your changes to Collisions are still here, but only on this page."],
  ["query", { sql: "SELECT 1" }, "Your SQL is still here, but only on this page."],
  ["legend title", { legendTitle: "Collisions per 100k" }, "The new legend title is still here, but only on this page."],
  ["legend labels", { legendLabelsByKey: { "fill:n:1/2": "Few", "fill:n:2/2": "Many" } }, "The new legend labels are still here, but only on this page."],
  ["name", { name: "Crashes" }, "The new layer name is still here, but only on this page."],
  ["filters", { filters: [{ field: "n", kind: "range", min: 1, max: null }] }, "Your changes to Collisions are still here, but only on this page."],
];
const MAP: [string, Record<string, unknown>, string][] = [
  ["name", { name: "Berlin crashes" }, "The new name is still here, but only on this page."],
  ["basemap", { basemap: "dark" }, "The new basemap is still here, but only on this page."],
  ["a widget", { widgets: [note("a", "first")] }, "Your changes to a note are still here, but only on this page."],
  ["the timeline", { timeline: { layerId: "gaps", field: "at", speed: 2 } }, "Your changes to the timeline are still here, but only on this page."],
];
const CASES: [string, "map" | "layer:collisions", Record<string, unknown>, string][] = [
  ...LAYER.map(([name, patch, words]): (typeof CASES)[number] => [`a layer's ${name}`, "layer:collisions", patch, words]),
  ...MAP.map(([name, patch, words]): (typeof CASES)[number] => [`the map's ${name}`, "map", patch, words]),
];
const make = (page: Page, lane: string, patch: Record<string, unknown>) => (lane === "map" ? page.editMap(patch) : page.edit("collisions", patch));
const shows = (page: Page, lane: string, patch: Record<string, unknown>) => expect(lane === "map" ? page.map() : page.layer()).toMatchObject(patch);

it.each(CASES)("keeps %s where the server broke or refused, sends exactly it again, and gives back what is stored when dismissed", async (_name, lane, patch, words) => {
  for (const [way, reason] of [["breaks before", null], ["refuses", "That is not possible."]] as const) {
    const page = builder(), before = page.stored();
    await page.settle();
    page.wrong(way);
    await make(page, lane, patch);
    shows(page, lane, patch);
    expect(page.cards()).toEqual([[lane, reason, words]]);
    expect(page.stored()).toBe(before);
    page.agrees();
    // Refused once more: the card stays, with the new reason.
    page.wrong("refuses");
    await page.again(lane);
    expect(page.cards()).toEqual([[lane, "That is not possible.", words]]);
    shows(page, lane, patch);
    await page.again(lane);
    expect([page.cards(), page.writes.map(({ body }) => body)]).toEqual([[], [patch, patch, patch]]);
    shows(page, lane, patch);
    page.agrees();
    expect(lane === "map" ? page.stored() : page.stored().layers[0]).toMatchObject(patch);
  }
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  await make(page, lane, patch);
  await page.dismiss(lane);
  expect(page.cards()).toEqual([]);
  expect(page.map()).toEqual(page.stored());
  expect(page.writes).toHaveLength(1);
});

it.each(CASES)("asks for %s after the server broke over it, and never stores it twice", async (_name, lane, patch) => {
  const page = builder();
  await page.settle();
  page.wrong("breaks after");
  await make(page, lane, patch);
  expect(page.cards()).toEqual([]);
  shows(page, lane, patch);
  expect([page.writes.length, page.stored()]).toEqual([1, expect.objectContaining({ editRevision: "r1" })]);
  page.agrees();
});

it("keeps the layer order as it was dragged, over layers that come later", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  page.h.value.reorderLayers(["gaps", "collisions"]);
  await page.settle();
  const order = () => page.map().layers.map((l) => l.id);
  expect([order(), page.cards()]).toEqual([["gaps", "collisions"], [["map", null, "The new layer order is still here, but only on this page."]]]);
  // Something else is stored, and the map is read again with a new layer in it.
  await page.editMap({ name: "Other" });
  expect(order()).toEqual(["gaps", "collisions"]);
  page.elsewhere({ layers: [...page.stored().layers, aLayer({ id: "new", name: "New", ordinal: 2 })] });
  page.h.value.reload();
  await page.settle();
  expect(order()).toEqual(["gaps", "collisions", "new"]);
  await page.again("map");
  expect(page.writes.at(-1)!.body).toEqual({ layerOrder: ["gaps", "collisions", "new"] });
  expect([order(), page.cards()]).toEqual([["gaps", "collisions", "new"], []]);
});

it("lets a newer change of the same setting take the place of the failed one, and of nothing else", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  await page.edit("collisions", { style: { ...page.layer().style, opacity: 0.4, pointRadius: 9 } });
  // Another setting is stored by itself, without the failed ones.
  await page.edit("collisions", { style: { ...page.layer().style, strokeWidth: 3 } });
  expect(page.stored().layers[0].style).toMatchObject({ opacity: 1, pointRadius: 4, strokeWidth: 3 });
  expect(page.layer().style).toMatchObject({ opacity: 0.4, pointRadius: 9, strokeWidth: 3 });
  await page.edit("collisions", { style: { ...page.layer().style, pointRadius: 7 } });
  expect(page.stored().layers[0].style).toMatchObject({ opacity: 1, pointRadius: 7 });
  expect(page.cards()).toHaveLength(1);
  await page.again("layer:collisions");
  // Never the old size again.
  expect(page.writes.at(-1)!.body).toMatchObject({ style: { opacity: 0.4, pointRadius: 7, strokeWidth: 3 } });
  expect(page.stored().layers[0].style).toMatchObject({ opacity: 0.4, pointRadius: 7, strokeWidth: 3 });
  expect(page.cards()).toEqual([]);
});

it("takes the place of a failed change with one that fails too, and sends only the newer", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before", "refuses");
  await page.edit("collisions", { legendTitle: "First" });
  await page.edit("collisions", { legendTitle: "Second" });
  expect([page.layer().legendTitle, page.cards()]).toEqual(["Second", [["layer:collisions", "That is not possible.", "The new legend title is still here, but only on this page."]]]);
  await page.again("layer:collisions");
  expect(page.writes.map(({ body }) => body.legendTitle)).toEqual(["First", "Second", "Second"]);
});

it("sends nothing where the stored value is picked again, and the card goes", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before", "breaks before");
  await page.edit("collisions", { visible: false });
  await page.editMap({ name: "New" });
  expect(page.cards()).toHaveLength(2);
  await page.edit("collisions", { visible: true });
  await page.editMap({ name: "Berlin" });
  expect([page.writes.length, page.cards(), page.layer().visible, page.map().name]).toEqual([2, [], true, "Berlin"]);
});

it("holds every failed change of a layer and of the map, and one that is refused holds back no other", async () => {
  const page = builder({ widgets: [note("a", "a"), note("b", "b")] });
  await page.settle();
  page.wrong("breaks before", "breaks before", "breaks before", "breaks before");
  await page.edit("collisions", { sql: "nonsense" });
  await page.edit("collisions", { legendTitle: "Title" });
  await page.editMap({ widgets: [note("a", "a2"), note("b", "b2")] });
  await page.editMap({ name: "New" });
  expect(page.h.render().kept!.lanes.map(({ lane, count }) => [lane, count])).toEqual([["layer:collisions", 2], ["map", 2]]);
  // One widget is written again and stored; the other is still not.
  await page.editMap({ widgets: page.map().widgets.map((w) => (w.id === "a" ? note("a", "a3") : w)) });
  expect(page.stored().widgets).toEqual([note("a", "a3"), note("b", "b")]);
  expect(page.map().widgets).toEqual([note("a", "a3"), note("b", "b2")]);
  page.wrong("refuses");
  await page.again("layer:collisions");
  expect(page.stored().layers[0]).toMatchObject({ sql: aLayer().sql, legendTitle: "Title" });
  expect(page.cards()).toEqual([["layer:collisions", "That is not possible.", "Your SQL is still here, but only on this page."], ["map", null, "Your changes to the note and the name are still here, but only on this page."]].map((row, i) => (i ? [row[0], row[1], expect.stringContaining("still here")] : row)));
  await page.again("map");
  expect(page.stored()).toMatchObject({ name: "New", widgets: [note("a", "a3"), note("b", "b2")] });
  expect(page.cards()).toHaveLength(1);
});

it("tries once however often it is pressed, cannot be dismissed meanwhile, and leaves a change made meanwhile on top", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  await page.edit("collisions", { legendTitle: "First" });
  const open = page.hold();
  page.h.render();
  const tries = [page.h.value.drafts.again("layer:collisions"), page.h.value.drafts.again("layer:collisions")];
  expect(page.h.render().kept!.lanes[0].trying).toBe(true);
  page.h.value.dismissKept("layer:collisions");
  expect(page.layer().legendTitle).toBe("First");
  page.h.render();
  void page.h.value.patchLayer("collisions", { legendTitle: "Second" });
  expect(page.layer().legendTitle).toBe("Second");
  open();
  await page.settle(); await Promise.all(tries);
  expect(page.writes.map(({ body }) => body.legendTitle)).toEqual(["First", "First", "Second"]);
  expect([page.layer().legendTitle, page.stored().layers[0].legendTitle, page.cards()]).toEqual(["Second", "Second", []]);
});

it("sends it once more where it is pressed twice and refused", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before", "refuses");
  await page.edit("collisions", { legendTitle: "First" });
  page.h.render();
  const tries = [page.h.value.drafts.again("layer:collisions"), page.h.value.drafts.again("layer:collisions")];
  await page.settle(); await Promise.all(tries);
  expect([page.writes.length, page.cards().length, page.h.render().kept!.lanes[0].trying]).toEqual([2, 1, false]);
});

it("stands through Undo, a map read again and a change of the assistant, and goes and comes with its layer", async () => {
  const page = builder();
  await page.settle();
  await page.editMap({ basemap: "dark" });
  page.wrong("breaks before");
  await page.edit("gaps", { legendTitle: "Gaps per km" });
  await page.h.value.applyHistory("undo");
  await page.settle();
  expect([page.map().basemap, page.layer("gaps").legendTitle, page.cards().length]).toEqual([null, "Gaps per km", 1]);
  page.h.value.reload();
  await page.settle();
  expect([page.layer("gaps").legendTitle, page.cards().length]).toEqual(["Gaps per km", 1]);
  await page.h.value.turn(async () => page.elsewhere({ name: "By the assistant" }));
  await page.settle();
  expect([page.map().name, page.layer("gaps").legendTitle, page.cards().length]).toEqual(["By the assistant", "Gaps per km", 1]);
  await page.h.value.deleteLayer("gaps");
  await page.settle();
  expect([page.map().layers.map((l) => l.id), page.cards()]).toEqual([["collisions"], []]);
  await page.h.value.applyHistory("undo");
  await page.settle();
  expect([page.layer("gaps").legendTitle, page.cards().length]).toEqual(["Gaps per km", 1]);
  expect(page.stored().layers[1].legendTitle).toBeNull();
});

it("sends nothing over what somebody else saved first, and lists the failed changes with the rest", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  await page.edit("collisions", { legendTitle: "Mine" });
  page.elsewhere({ name: "Theirs" });
  await page.edit("gaps", { visible: false });
  expect(page.h.render().stale).toBe(true);
  const theirs = page.stored(), writes = page.writes.length;
  await page.again("layer:collisions");
  expect([page.stored(), page.writes.length]).toEqual([theirs, writes]);
  expect(mapChanges({ saved: page.h.render().savedMap, held: page.map(), typed: {}, open: null }).map((c) => c.name)).toEqual(["Collisions: legend title", "Lane gaps"]);
});

const dropped = (page: Page) => mapChanges({ saved: page.h.render().savedMap, held: page.map(), typed: {}, open: null }).map((c) => c.name);

it.each([
  ["what somebody else saved, the same setting", (page: Page) => page.layerElsewhere("collisions", { legendTitle: "Theirs" }, "jonas")],
  ["what somebody else saved, another setting", (page: Page) => page.layerElsewhere("gaps", { visible: false }, "jonas")],
  ["the same setting, saved by the same person somewhere else", (page: Page) => page.layerElsewhere("collisions", { legendTitle: "Mine, elsewhere" }, "lena")],
  ["the same setting, saved by nobody knows whom", (page: Page) => page.layerElsewhere("collisions", { legendTitle: "Theirs" })],
])("stops where the map read again brings %s", async (_name, saves) => {
  for (const read of ["reload", "assistant"] as const) {
    const page = builder();
    await page.settle();
    page.wrong("breaks before");
    await page.edit("collisions", { legendTitle: "Mine" });
    saves(page);
    const byOther = (page.stored() as { lastChangedBy?: { sqlName: string } }).lastChangedBy?.sqlName === "jonas";
    if (read === "assistant" && !byOther) continue;
    if (read === "reload") page.h.value.reload();
    else await page.h.value.turn(async () => {});
    await page.settle();
    const theirs = page.stored(), writes = page.writes.length;
    expect([page.h.render().stale, page.layer().legendTitle]).toEqual([true, "Mine"]);
    expect(dropped(page)).toEqual(["Collisions: legend title"]);
    await page.again("layer:collisions");
    expect([page.stored(), page.writes.length]).toEqual([theirs, writes]);
  }
});

it("goes on where the map read again holds what the same person did beside it", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  await page.edit("collisions", { legendTitle: "Mine" });
  page.layerElsewhere("collisions", { visible: false }, "lena");
  page.h.value.reload();
  await page.settle();
  expect([page.h.render().stale, page.layer().legendTitle, page.layer().visible, page.cards().length]).toEqual([false, "Mine", false, 1]);
  await page.again("layer:collisions");
  expect([page.stored().layers[0], page.cards()]).toEqual([expect.objectContaining({ legendTitle: "Mine", visible: false }), []]);
});

it("lets what the assistant set take the place of the same failed setting, and of nothing else", async () => {
  const page = builder({ widgets: [note("a", "a"), note("b", "b")] });
  await page.settle();
  page.wrong("breaks before", "breaks before", "breaks before");
  await page.edit("collisions", { legendTitle: "Mine", ...style({ opacity: 0.4 }) });
  await page.editMap({ widgets: [note("a", "a2"), note("b", "b2")] });
  await page.editMap({ name: "My name" });
  await page.h.value.turn(async () => {
    page.layerElsewhere("collisions", { legendTitle: "The assistant’s" }, "lena");
    page.elsewhere({ name: "The assistant’s", widgets: [note("a", "a3"), note("b", "b")] }, "lena");
  });
  await page.settle();
  expect([page.h.render().stale, page.map().name, page.layer().legendTitle, page.layer().style.opacity]).toEqual([false, "The assistant’s", "The assistant’s", 0.4]);
  expect(page.map().widgets).toEqual([note("a", "a3"), note("b", "b2")]);
  await page.again("layer:collisions");
  await page.again("map");
  expect(page.stored()).toMatchObject({ name: "The assistant’s", widgets: [note("a", "a3"), note("b", "b2")] });
  expect(page.stored().layers[0]).toMatchObject({ legendTitle: "The assistant’s", style: { opacity: 0.4 } });
  expect(page.cards()).toEqual([]);
});

it("stores a color, and a widget, as it was chosen: never mixed with the stored one", async () => {
  const rgb = (r: number, g: number, b: number) => ({ stroke: { r, g, b } }) as unknown as Partial<Layer["style"]>;
  const sum = (over: object) => ({ ...note("a", "a"), type: "formula", agg: "count", aggField: null, ...over }) as unknown as MapWidget;
  const page = builder({ widgets: [sum({})], layers: [aLayer({ style: { ...aLayer().style, ...rgb(255, 0, 0) } })] });
  await page.settle();
  page.wrong("breaks before", "breaks before");
  await page.edit("collisions", { style: { ...page.layer().style, ...rgb(0, 0, 255) } });
  await page.editMap({ widgets: [sum({ agg: "sum", aggField: "n" })] });
  await page.edit("collisions", { style: { ...page.layer().style, ...rgb(0, 255, 0) } });
  await page.editMap({ widgets: [sum({ agg: "sum", aggField: "m" })] });
  expect(page.stored().layers[0].style).toMatchObject(rgb(0, 255, 0));
  expect(page.stored().widgets).toEqual([sum({ agg: "sum", aggField: "m" })]);
  expect(page.cards()).toEqual([]);
});

it("saves one setting of the labels without the failed one beside it, however the panel hands it over", async () => {
  const label = { attribute: "n", size: 12, weight: "normal" } as unknown as Layer["style"]["label"];
  for (const how of ["object", "function"] as const) {
    const page = builder({ layers: [aLayer({ style: { ...aLayer().style, label } })] });
    await page.settle();
    page.wrong("breaks before");
    await page.edit("collisions", { style: { ...page.layer().style, label: { ...label, weight: "bold" } } });
    const shown = page.layer().style.label!;
    page.h.render();
    void page.h.value.patchLayer("collisions", how === "object" ? { style: { ...page.layer().style, label: { ...shown, size: 20 } } }
      : (layer) => ({ style: { ...layer.style, label: { ...shown, size: 20 } } }));
    await page.settle();
    expect(page.stored().layers[0].style.label).toEqual({ ...label, size: 20 });
    expect([page.layer().style.label, page.cards().length]).toEqual([{ ...label, size: 20, weight: "bold" }, 1]);
  }
});

it("brings the kind of layer along where a change was made in one that failed to be stored", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  const cells = { type: "hexbin", cellKm: 1, aggregate: { fn: "count" } };
  await page.edit("collisions", { viz: cells });
  await page.edit("collisions", { viz: { ...page.layer().viz, cellKm: 2 } });
  expect(page.stored().layers[0].viz).toEqual({ ...cells, cellKm: 2 });
  expect(page.cards()).toEqual([]);
});

it("starts a gesture from what the page holds, and reads a layer's values as they are stored", async () => {
  const page = builder();
  await page.settle();
  page.wrong("breaks before");
  await page.edit("collisions", { viz: { type: "points" }, filters: [{ field: "n", kind: "range", min: 1, max: null }] });
  const { heldLayer, settledLayer, keepsLayer } = page.h.render();
  expect(heldLayer("collisions")!.filters).toHaveLength(1);
  expect(settledLayer("collisions")!.filters).toEqual([]);
  expect([keepsLayer("collisions"), keepsLayer("gaps")]).toEqual([true, false]);
});
