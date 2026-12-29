import { afterEach, describe, expect, it, vi } from "vitest";
import { RecipeEditor } from "./use-recipe-edits";
import { WorkflowDocument } from "./workflow-document";
import { wire } from "./fetch-wire";
import type { SaveState } from "./use-layout-saves";
import type { WorkflowListing, WorkflowStep } from "../workflow-model";
import type { LayoutRead } from "./placement";
/** Resolves the wait before a save's next try. */
let resume: (() => void)[] = [];
vi.mock("../server-wait", async (original) => ({ ...await original<typeof import("../server-wait")>(), pause: () => new Promise<void>((done) => { resume.push(done); }) }));

/**
 * A node's edit whose answer never came: the workflow is read before the
 * edit is sent again, and taken for stored only where the read differs by
 * this edit and by nothing else.
 */
const path = "/api/recipes/w/steps/a";
const before = { distance: 10, input: "points" };
const sent = { distance: 99, input: "points" };
const next = { distance: 120, input: "points" };
const step = (id: string, parameters: Record<string, unknown>, proposedParameters: Record<string, unknown> | null = null) => ({ id, ordinal: 0, operation: "buffer", parameters, proposedParameters } as unknown as WorkflowStep);
const recipe = (editRevision: string, ...steps: WorkflowStep[]) => ({ id: "w", name: "Workflow", editRevision, steps } as unknown as WorkflowListing);
const layout = (editRevision: string): LayoutRead => ({ steps: { a: { x: 0, y: 0 } }, sources: {}, notes: [], updatedAt: null, editRevision });
const B = step("b", { distance: 1 });
function setup() {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const states: SaveState[] = []; const accepted = vi.fn();
  const document = new WorkflowDocument("w");
  document.install(recipe("seen", step("a", before), B), layout("seen"));
  const editor = new RecipeEditor("w", { onState: (s) => states.push(s), onAccepted: accepted }, { lockReason: () => null, say() {} }, document);
  const patch = () => w.pending("PATCH", path);
  /** Answers the reads of the workflow with what the server holds. */
  const holds = async (revision: string, a: WorkflowStep, b = B, at = layout(revision)) => {
    w.pending("GET", "/api/recipes/w")[0].ok({ recipe: recipe(revision, a, b) });
    w.pending("GET", "/api/recipes/w/layout")[0].ok({ layout: at });
    await w.settle();
  };
  return { w, editor, document, states, accepted, patch, holds, methods: () => w.calls.map((x) => x.method) };
}
const observe = <T,>(p: Promise<T>) => { const result: { value: T | "pending" | "rejected" } = { value: "pending" }; void p.then((v) => { result.value = v; }, () => { result.value = "rejected"; }); return result; };
const STALE = [409, "stale_revision", "This item has changed. Reload it before trying again."] as const;
afterEach(() => { resume = []; vi.unstubAllGlobals(); });

describe("an edit whose answer never came", () => {
  it.each(["cut", "truncated", "bodyFailure"] as const)("%s: goes out again before the edit queued behind it, and every caller waits for it", async (lost) => {
    const c = setup(); const first = observe(c.editor.edit("a", sent));
    const queued = observe(c.editor.edit("a", next)); const waiting = observe(c.editor.settled());
    c.patch()[0][lost](); await c.w.settle();
    expect(c.methods()).toEqual(["PATCH", "GET", "GET"]);
    await c.holds("seen", step("a", before));
    expect(c.patch()[0].body).toEqual({ parameters: sent });
    expect(c.patch()[0].headers.get("X-Edit-Revision")).toBe("seen");
    expect([first.value, queued.value, waiting.value]).toEqual(["pending", "pending", "pending"]);
    c.patch()[0].ok({ step: step("a", sent), applied: "active", editRevision: "one" }); await c.w.settle();
    expect(first.value).toMatchObject({ kind: "accepted" });
    expect(c.patch()[0].body).toEqual({ parameters: next });
    c.patch()[0].ok({ step: step("a", next), applied: "active", editRevision: "two" }); await c.w.settle();
    expect(queued.value).toMatchObject({ kind: "accepted" }); expect(waiting.value).toBeNull();
    expect(c.states.some((state) => state.kind === "failed")).toBe(false);
  });

  it.each(["active", "proposed"] as const)("is found stored as the %s definition, never sent twice, and the next edit builds on it", async (applied) => {
    const c = setup(); const outcome = observe(c.editor.edit("a", sent));
    c.patch()[0].truncated(); await c.w.settle();
    await c.holds("stored", applied === "active" ? step("a", { input: "points", distance: 99 }) : step("a", before, sent));
    expect(outcome.value).toMatchObject({ kind: "accepted", applied }); expect(await c.editor.settled()).toBeNull();
    expect(c.states.at(-1)?.kind).toBe("saved"); expect(c.accepted).toHaveBeenCalledOnce();
    expect(c.document.revision).toBe("stored");
    const following = c.editor.edit("a", next);
    expect(c.patch()[0].headers.get("X-Edit-Revision")).toBe("stored");
    c.patch()[0].ok({ step: step("a", next), applied: "active", editRevision: "next" }); await following;
    expect(c.methods()).toEqual(["PATCH", "GET", "GET", "PATCH"]);
  });

  it("is found stored under the name its dataset will have", async () => {
    const c = setup(); const outcome = observe(c.editor.edit("a", { ...before, name: "Harbour lights" }));
    c.patch()[0].cut(); await c.w.settle();
    await c.holds("stored", step("a", { ...before, name: "harbour_lights" }));
    expect(outcome.value).toMatchObject({ kind: "accepted" });
  });

  it("keeps a newer draft of the node when an older edit is found stored", async () => {
    const c = setup(); const first = c.editor.edit("a", sent); const queued = c.editor.edit("a", next);
    c.patch()[0].truncated(); await c.w.settle(); await c.holds("stored", step("a", sent));
    expect((await first).kind).toBe("accepted"); expect(c.editor.drafts.get("a")?.parameters).toEqual(next);
    c.patch()[0].ok({ step: step("a", next), applied: "active" }); await queued;
    expect(c.editor.drafts.get("a")).toBeNull();
  });

  it.each([
    ["another edit of the node", step("a", { distance: 5, input: "points" }), B, layout("theirs")],
    ["an edit of another node beside it", step("a", sent), step("b", { distance: 2 }), layout("theirs")],
    ["a node moved beside it", step("a", sent), B, { ...layout("theirs"), steps: { a: { x: 48, y: 0 } } }],
    ["a layout read a moment later", step("a", sent), B, layout("later")],
  ])("never takes somebody else's change for its own: %s", async (_what, a, b, at) => {
    const c = setup(); const outcome = observe(c.editor.edit("a", sent));
    c.patch()[0].cut(); await c.w.settle(); await c.holds("theirs", a, b, at);
    expect(c.patch()[0].headers.get("X-Edit-Revision")).toBe("seen");
    c.patch()[0].refuse(...STALE); await c.w.settle(); await c.holds("theirs", a, b, at);
    expect(outcome.value).toMatchObject({ kind: "refused", code: "stale_revision" });
    expect(c.document.stale).toBe(true);
    expect(c.document.step("b")).toEqual(B);
    expect(c.states.at(-1)?.kind).toBe("stale");
  });

  it("waits, and says so, while neither the edit nor the read is answered", async () => {
    const c = setup(); const outcome = observe(c.editor.edit("a", sent));
    c.patch()[0].refuse(503, "later", "Come back later."); await c.w.settle();
    for (let tries = 0; tries < 3; tries++) {
      expect(c.document.saves.snapshot().since).not.toBeNull();
      expect(resume).toHaveLength(1); resume.pop()!(); await c.w.settle();
      for (const read of c.w.pending("GET", /recipes/)) read.cut();
      await c.w.settle();
    }
    expect(outcome.value).toBe("pending"); expect(c.methods().filter((method) => method === "PATCH")).toHaveLength(1);
    resume.pop()!(); await c.w.settle(); await c.holds("seen", step("a", before));
    c.patch()[0].ok({ step: step("a", sent), applied: "active" }); await c.w.settle();
    expect(outcome.value).toMatchObject({ kind: "accepted" });
    expect(c.document.saves.snapshot()).toEqual({ out: false, since: null, late: true });
  });

  it.each(["4xx", "5xx", "clean"])("%s control settles and a subsequent edit proceeds", async (answer) => {
    const c = setup(); const outcome = observe(c.editor.edit("a", sent)); const call = c.patch()[0];
    if (answer === "clean") call.ok({ step: step("a", sent), applied: "active" }); else call.refuse(answer === "4xx" ? 422 : 500, "invalid", "Cannot save");
    if (answer === "5xx") await c.w.unchanged("w");
    await c.w.settle(); expect(outcome.value).toMatchObject({ kind: answer === "clean" ? "accepted" : answer === "4xx" ? "refused" : "failed" });
    const second = c.editor.edit("a", next); c.patch()[0].ok({ step: step("a", next), applied: "active" }); expect((await second).kind).toBe("accepted"); expect(await c.editor.settled()).toBeNull();
  });

  it("control: a removal is never sent twice by itself, whatever its answer", async () => {
    for (const lost of ["cut", "truncated", "busy"] as const) {
      const c = setup(); const result = observe(c.editor.remove("a")); await c.w.settle();
      const call = c.w.pending("DELETE", path)[0];
      if (lost === "busy") call.refuse(503, "later", "Come back later."); else call[lost]();
      await c.w.settle();
      expect(result.value).toMatchObject({ kind: "failed" });
      expect(c.methods()).toEqual(["DELETE"]);
    }
  });
});
