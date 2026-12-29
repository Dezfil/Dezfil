import { afterEach, describe, expect, it, vi } from "vitest";
import { wire } from "./fetch-wire";
import { LayoutSaveCoordinator, type LayoutSnapshot, type SaveState } from "./layout-save-coordinator";
import { BIKES, DISTRICTS, POPULATION, RACKS, RACKS_ARRANGED, graphOf, layoutOf } from "./canvas-fixtures";
import { initialPositions, type LayoutNote, type LayoutRead } from "./placement";
import { reconcileNodes } from "./reconcile-nodes";
import { screenPositions } from "./screen-positions";
import { flowNodes } from "./to-flow";
import type { WorkflowListing } from "../workflow-model";
import { WorkflowDocument } from "./workflow-document";

const W = "w1";
const LOCK = "Canvas locked. Unlock to edit.";
const EMPTY: LayoutRead = { steps: {}, sources: {}, notes: [], updatedAt: null };

describe("the production layout save coordinator", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([false, true])("carries failed note text through a node move (queued: %s)", async (queued) => {
    const w = wire();
    vi.stubGlobal("fetch", w.fetch);
    const states: SaveState[] = [];
    const note: LayoutNote = { id: "note", text: "saved note", x: 0, y: 0, w: 240, h: 160, color: "yellow" };
    const layout = { ...EMPTY, steps: { n1: { x: 0, y: 0 } }, notes: [note], editRevision: "before" };
    const document = new WorkflowDocument(W);
    document.accept(layout);
    const coordinator = new LayoutSaveCoordinator(W, layout, {
      graph: { members: [], edges: [], presentSourceCount: 0 },
      onState: (state) => states.push(state),
      lockReason: () => null,
      say: () => {},
    }, document);
    const notes = [{ ...note, text: "keep this unsaved note" }];
    coordinator.save({ positions: layout.steps, notes });
    await w.settle();
    const moved = { positions: { n1: { x: 48, y: 40 } }, notes };
    if (queued) coordinator.save(moved);
    w.pending("PUT", `/api/recipes/${W}/layout`)[0].refuse(500, "internal", "The server failed.");
    await w.unchanged(W);
    if (!queued) {
      expect(states.at(-1)?.kind).toBe("failed");
      coordinator.save(moved);
      await w.settle();
    }
    const save = w.pending("PUT", `/api/recipes/${W}/layout`)[0];
    expect(save.body).toEqual({ steps: moved.positions, sources: {}, notes });
    expect(save.headers.get("X-Edit-Revision")).toBe("before");
    save.ok({ layout: { ...layout, steps: moved.positions, notes, editRevision: "after" } });
    await document.idle();
    expect(document.layout?.notes).toEqual(notes);
    expect(document.layout?.steps).toEqual(moved.positions);
    expect(document.revision).toBe("after");
    expect(states.at(-1)?.kind).toBe("saved");
    expect(coordinator.pending()).toBe(false);
  });

  it("saves the place a step landed on with the next move of another tile", async () => {
    const w = wire();
    vi.stubGlobal("fetch", w.fetch);
    const written = layoutOf({ [DISTRICTS]: RACKS_ARRANGED[DISTRICTS], [BIKES]: RACKS_ARRANGED[BIKES], [POPULATION]: RACKS_ARRANGED[POPULATION], joined: RACKS_ARRANGED.joined });
    const layout: LayoutRead = { ...written, editRevision: "before" };
    const document = new WorkflowDocument(W);
    document.accept(layout);
    const before = graphOf(RACKS.slice(0, 1), written);
    const after = graphOf(RACKS);
    const coordinator = new LayoutSaveCoordinator(W, layout, { graph: after, onState: () => {}, lockReason: () => null, say: () => {} }, document);
    const nodes = reconcileNodes(flowNodes(before, initialPositions(before, layout)), after, layout, {})!;
    await w.settle();
    // Landing alone sends nothing.
    expect(w.pending("PUT", `/api/recipes/${W}/layout`)).toEqual([]);
    const moved = nodes.map((n) => (n.id === "joined" ? { ...n, position: { x: 288, y: 240 } } : n));
    coordinator.save({ positions: screenPositions(moved, {}), notes: [] });
    await w.settle();
    expect(w.pending("PUT", `/api/recipes/${W}/layout`)[0].body).toMatchObject({ steps: { joined: { x: 288, y: 240 }, keyed: { x: 528, y: 184 } } });
  });

  it("keeps a failed snapshot recoverable but sends no Retry while the canvas is locked", async () => {
    const w = wire();
    vi.stubGlobal("fetch", w.fetch);
    const states: SaveState[] = [];
    const said: string[] = [];
    let reason: string | null = null;
    const coordinator = new LayoutSaveCoordinator(W, EMPTY, {
      graph: { members: [], edges: [], presentSourceCount: 0 },
      onState: (state) => states.push(state),
      lockReason: () => reason,
      say: (text) => said.push(text),
    });
    const snapshot: LayoutSnapshot = { positions: { n1: { x: 48, y: 40 } }, notes: [] };

    coordinator.save(snapshot);
    await w.settle();
    const first = w.pending("PUT", `/api/recipes/${W}/layout`)[0];
    expect(first.body).toEqual({ steps: { n1: { x: 48, y: 40 } }, sources: {}, notes: [] });
    first.refuse(500, "internal", "The server failed.");
    await w.unchanged(W);
    const failed = states.at(-1);
    expect(failed?.kind).toBe("failed");
    if (!failed || failed.kind !== "failed") throw new Error("the failed save offered no Retry");

    reason = LOCK;
    failed.retry();
    await w.settle();
    const escaped = w.pending("PUT", `/api/recipes/${W}/layout`).map((call) => ({ method: call.method, path: call.path, body: call.body }));
    expect({ count: escaped.length, escaped }).toEqual({ count: 0, escaped: [] });
    expect(said.at(-1)).toBe(LOCK);
    expect(states.at(-1)).toBe(failed);

    reason = null;
    failed.retry();
    await w.settle();
    const retry = w.pending("PUT", `/api/recipes/${W}/layout`)[0];
    expect(retry.body).toEqual(first.body);
    retry.ok({ layout: { ...EMPTY, steps: { n1: { x: 48, y: 40 } }, updatedAt: "2026-08-30T00:00:00.000Z" } });
    await w.settle();
    expect(states.at(-1)?.kind).toBe("saved");
  });
});

it("undoing a note removal restores the first note before the second", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const notes: LayoutNote[] = [
    { id: "na_ly", x: 48, y: 280, w: 176, h: 96, color: "yellow", text: "first" },
    { id: "nb_ly", x: 288, y: 280, w: 176, h: 96, color: "green", text: "second" },
  ];
  const layout = { ...EMPTY, notes, editRevision: "before" };
  const document = new WorkflowDocument(W); document.accept(layout);
  const coordinator = new LayoutSaveCoordinator(W, layout, { graph: { members: [], edges: [], presentSourceCount: 0 }, onState() {}, lockReason: () => null, say() {} }, document);
  coordinator.save({ positions: {}, notes: notes.slice(1) });
  w.pending("PUT", `/api/recipes/${W}/layout`)[0].ok({ layout: { ...layout, notes: notes.slice(1), editRevision: "removed" } });
  await document.idle();
  coordinator.restore({ positions: {}, notes }, { place: [], drop: [] });
  const inverse = w.pending("PUT", `/api/recipes/${W}/layout`)[0];
  expect((inverse.body as { notes: LayoutNote[] }).notes[0]).toEqual(notes[0]);
  expect(inverse.headers.get("X-Edit-Revision")).toBe("removed");
  inverse.ok({ layout: { ...layout, editRevision: "restored" } }); await document.idle();
  expect(document.layout?.notes).toEqual(notes);
  vi.unstubAllGlobals();
});

describe("an arrangement whose answer never came", () => {
  afterEach(() => vi.unstubAllGlobals());
  const recipe = (editRevision: string, name = "Workflow") => ({ id: W, name, editRevision, steps: [{ id: "n1", parameters: {} }] }) as unknown as WorkflowListing;
  const layout: LayoutRead = { ...EMPTY, steps: { n1: { x: 0, y: 0 } }, editRevision: "seen" };
  const moved = { n1: { x: 48, y: 40 } };
  function setup() {
    const w = wire(); vi.stubGlobal("fetch", w.fetch);
    const states: SaveState[] = [];
    const document = new WorkflowDocument(W); document.install(recipe("seen"), layout);
    const coordinator = new LayoutSaveCoordinator(W, layout, { graph: { members: [], edges: [], presentSourceCount: 0 }, onState: (state) => states.push(state), lockReason: () => null, say() {} }, document);
    coordinator.save({ positions: moved, notes: [] });
    const put = () => w.pending("PUT", `/api/recipes/${W}/layout`);
    const holds = async (revision: string, held: LayoutRead, name?: string) => {
      w.pending("GET", `/api/recipes/${W}`)[0].ok({ recipe: recipe(revision, name) });
      w.pending("GET", `/api/recipes/${W}/layout`)[0].ok({ layout: { ...held, editRevision: revision } });
      await w.settle();
    };
    return { w, states, document, coordinator, put, holds };
  }

  it("is found stored and not sent again", async () => {
    const c = setup();
    c.put()[0].cut(); await c.w.settle(); await c.holds("stored", { ...layout, steps: moved, updatedAt: "now" });
    await c.document.idle();
    expect(c.w.calls.map((call) => call.method)).toEqual(["PUT", "GET", "GET"]);
    expect(c.document.revision).toBe("stored");
    expect(c.states.map((state) => state.kind)).toEqual(["saving", "saved"]);
    expect(c.coordinator.pending()).toBe(false);
  });

  it("goes out again when it did not arrive, and never over somebody else's change", async () => {
    const c = setup();
    c.put()[0].cut(); await c.w.settle(); await c.holds("theirs", { ...layout, steps: moved }, "Renamed by somebody else");
    expect(c.put()[0].body).toEqual({ steps: moved, sources: {}, notes: [] });
    expect(c.put()[0].headers.get("X-Edit-Revision")).toBe("seen");
    c.put()[0].refuse(409, "stale_revision", "This item has changed. Reload it before trying again.");
    await c.w.settle(); await c.holds("theirs", { ...layout, steps: moved }, "Renamed by somebody else"); await c.document.idle();
    expect(c.states.at(-1)?.kind).toBe("stale");
    expect(c.document.recipe?.name).toBe("Workflow");
  });
});
