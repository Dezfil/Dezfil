import { act, useEffect, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import type { WorkflowStep } from "../workflow-model";
import { WorkflowScreen } from "../WorkflowScreen";
import { useEdits } from "./edits-context";
import { wire, type Wire } from "./fetch-wire";
import type { RecipeEdits } from "./use-recipe-edits";
import type { WorkflowCanvas } from "./WorkflowCanvas";
import type { WorkflowStage } from "./WorkflowStage";
import { readWorkflowPage, type PageRead } from "./workflow-read";

/**
 * Undo or Redo is pressed on a workflow that takes no more changes. The step
 * is made of ordinary changes, and none of them is the person's: the page says
 * that nothing was undone, as a map does, and holds nothing as unsaved.
 */

const probe = vi.hoisted(() => ({ edits: null as unknown }));
vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w" }));
vi.mock("next/dynamic", async () => {
  const { WorkflowCanvas: Canvas } = await import("./WorkflowCanvas");
  return { default: () => (props: ComponentProps<typeof WorkflowCanvas>) => <Canvas {...props} /> };
});
vi.mock("./workflow-read", async (original) => ({ ...await original<typeof import("./workflow-read")>(), readWorkflowPage: vi.fn() }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("./WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }), WorkflowAssistantDoor: () => null }));
vi.mock("./CanvasFurniture", async (original) => ({ ...await original<typeof import("./CanvasFurniture")>(), CanvasFurniture: () => null }));
vi.mock("./CanvasPane", () => ({ CanvasPane: function Pane() { const edits = useEdits(); useEffect(() => { probe.edits = edits; }); return null; } }));
vi.mock("./CanvasStage", () => ({ CanvasStage: () => null }));
vi.mock("./CanvasResults", () => ({ CanvasResults: () => null }));
vi.mock("./CanvasGrid", () => ({ CanvasGrid: () => null }));
vi.mock("./CanvasMinimap", () => ({ CanvasMinimap: () => null }));
vi.mock("@xyflow/react", async (original) => {
  const flow = await original<typeof import("@xyflow/react")>(), updateNodeInternals = () => {};
  return {
    ...flow,
    useUpdateNodeInternals: () => updateNodeInternals,
    // The real store and hooks, without browser geometry or gestures.
    ReactFlow: function FlowHost({ nodes, children }: ComponentProps<typeof WorkflowStage>) {
      const store = flow.useStoreApi();
      useEffect(() => { if (nodes) store.getState().setNodes(nodes); }, [nodes, store]);
      return <div>{children}</div>;
    },
  };
});

const WORKFLOW = "/api/recipes/w";
const step = (id: string, distance: number): WorkflowStep => ({ id, ordinal: id === "near" ? 0 : 1, operation: "buffer", parameters: { distance, name: id }, proposedParameters: null,
  output: null, reads: [], condition: "never_run", conditions: ["never_run"], causes: [], missingInputs: [], inputs: [], latestAttempt: null, lastSuccessAt: null });
const recipe = (editRevision: string, steps: WorkflowStep[]): PageRead["recipe"] => ({ id: "w", name: "Stops", editRevision, projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
  summary: { nodes: steps.length, sources: 0, liveOutputs: 0, status: "never_run", count: 1 }, steps });
const STEPS = [step("near", 100), step("far", 900)];

let host: ReturnType<typeof installDomHost>, container: HostElement, root: ReturnType<typeof createRoot>, w: Wire;
const flush = (work: () => unknown = () => {}) => act(async () => { await work(); await setImmediate(); });
const edits = () => probe.edits as RecipeEdits;
const press = (way: "undo" | "redo") => flush(() => host.document.querySelector(`[data-${way}]`)!.click());
const answer = (method: string, path: string, body: object) => flush(() => w.pending(method, path)[0].ok(body));
const card = () => container.querySelectorAll("[data-state-card]").map((one) => ({ says: one.querySelectorAll("p").map((p) => p.textContent), offers: one.querySelectorAll("button").map((b) => b.textContent.trim()) }));
const LAYOUT = { steps: { near: { x: 0, y: 40 }, far: { x: 400, y: 40 } }, sources: {}, notes: [], updatedAt: "now" };
/** Everything the page reads meanwhile is answered with the workflow as it stands. */
const readAgain = async (now: PageRead["recipe"]) => {
  for (let more = 0; more < 4; more++) {
    for (const call of w.pending("GET", WORKFLOW)) await flush(() => call.ok({ recipe: now }));
    for (const call of w.pending("GET", `${WORKFLOW}/layout`)) await flush(() => call.ok({ layout: { ...LAYOUT, editRevision: now.editRevision } }));
  }
};

beforeEach(async () => {
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  container = host.document.createElement("div"); host.document.body.appendChild(container);
  for (const id of ["header-actions-left", "header-crumb-slot"]) { const slot = host.document.createElement("div"); slot.setAttribute("id", id); host.document.body.appendChild(slot); }
  root = createRoot(container as unknown as Element);
  vi.mocked(readWorkflowPage).mockResolvedValue({ recipe: recipe("one", STEPS), layout: { ...LAYOUT, editRevision: "one" }, tables: [], operations: [] });
  w = wire(); vi.stubGlobal("fetch", w.fetch);
  await flush(() => root.render(<WorkflowScreen id="w" />));
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); probe.edits = null; });

/** A distance typed and saved: the step that Undo takes back. */
async function edited() {
  await flush(() => { void edits().edit("near", { distance: 250, name: "near" }); });
  const near = step("near", 250);
  await answer("PATCH", `${WORKFLOW}/steps/near`, { step: near, applied: "active", editRevision: "two" });
  await readAgain(recipe("two", [near, STEPS[1]]));
  return recipe("two", [near, STEPS[1]]);
}
const LENA = { lastChangedAt: "2026-12-30T10:00:00Z", lastChangedBy: { name: "Lena Roth", sqlName: "lena_roth" } };
type Refusal = [status: number, code: string, message: string];
const GONE: Refusal = [404, "not_found", "The requested resource was not found."];
const REFUSED: [string, Refusal, (now: PageRead["recipe"]) => Promise<void>, string, string][] = [
  ["a newer version", [409, "stale_revision", "This item has changed. Reload it before trying again."], (now: PageRead["recipe"]) => readAgain({ ...now, ...LENA, editRevision: "theirs" }), "Lena saved a newer version of this workflow", "Reload"],
  ["a workflow that is gone", GONE, () => flush(() => w.pending("GET", WORKFLOW)[0].refuse(...GONE)), "This workflow is no longer available", "Go to Workflows"],
  ["a role that only looks", [403, "forbidden", "You are a Viewer here, so you can look but not change it."], async () => {}, "You can no longer edit this workflow", "Reload"],
];

it.each(REFUSED)("an undo refused for %s says that nothing was undone, and leaves nothing unsaved", async (_, refusal, asked, title, way) => {
  const now = await edited();
  await press("undo");
  await readAgain(now);
  await flush(() => w.pending("PATCH", `${WORKFLOW}/steps/near`)[0].refuse(...refusal));
  await asked(now);
  expect(card()).toEqual([{ says: [title, "Nothing was undone."], offers: [way] }]);
  // The field shows what is saved, not what the undo would have put there.
  expect(edits().drafts!.get("near")).toBeNull();
});

it("a redo says that nothing was redone", async () => {
  const now = await edited();
  await press("undo");
  await readAgain(now);
  await answer("PATCH", `${WORKFLOW}/steps/near`, { step: STEPS[0], applied: "active", editRevision: "three" });
  const back = recipe("three", STEPS);
  await readAgain(back);
  await press("redo");
  await readAgain(back);
  await flush(() => w.pending("PATCH", `${WORKFLOW}/steps/near`)[0].refuse(...REFUSED[0][1]));
  await REFUSED[0][2](back);
  expect(card()).toEqual([{ says: [REFUSED[0][3], "Nothing was redone."], offers: ["Reload"] }]);
});

it("an undo that would bring a removed step back says it too", async () => {
  await flush(() => { void edits().remove("far"); });
  await answer("DELETE", `${WORKFLOW}/steps/far`, { removed: "far", output: null, readers: [], outputsRemain: false, message: "Removed.", editRevision: "two" });
  const now = recipe("two", [STEPS[0]]);
  await readAgain(now);
  await press("undo");
  await readAgain(now);
  await flush(() => w.pending("POST", `${WORKFLOW}/steps/far/restore`)[0].refuse(...REFUSED[0][1]));
  await REFUSED[0][2](now);
  expect(card()).toEqual([{ says: [REFUSED[0][3], "Nothing was undone."], offers: ["Reload"] }]);
});

it.each(["undo", "redo"] as const)("%s in a workflow that is gone by the time it is read has the card too, and no line beside it", async (way) => {
  let now = await edited();
  if (way === "redo") {
    await press("undo");
    await readAgain(now);
    await answer("PATCH", `${WORKFLOW}/steps/near`, { step: STEPS[0], applied: "active", editRevision: "three" });
    now = recipe("three", STEPS);
    await readAgain(now);
  }
  await press(way);
  for (const call of w.pending("GET", WORKFLOW)) await flush(() => call.refuse(...GONE));
  expect(card()).toEqual([{ says: ["This workflow is no longer available", `Nothing was ${way === "undo" ? "undone" : "redone"}.`], offers: ["Go to Workflows"] }]);
  expect(container.querySelectorAll("[data-canvas-notice]").map((one) => one.textContent)).toEqual([]);
  expect(w.pending("PATCH", `${WORKFLOW}/steps/near`)).toEqual([]);
});

it("speaks of a change made by hand while the workflow is read, where that finds nothing", async () => {
  await edited();
  await press("undo");
  await flush(() => { void edits().remove("far"); });
  for (const call of w.pending("GET", WORKFLOW)) await flush(() => call.refuse(...GONE));
  expect(card()).toEqual([{ says: ["This workflow is no longer available", "Your last change is not saved."], offers: ["Go to Workflows"] }]);
});

it("names what was changed by hand while the undo was on its way, and only that", async () => {
  const now = await edited();
  await press("undo");
  await readAgain(now);
  await flush(() => { void edits().edit("far", { distance: 950, name: "far" }); });
  await flush(() => w.pending("PATCH", `${WORKFLOW}/steps/near`)[0].refuse(...REFUSED[0][1]));
  await REFUSED[0][2](now);
  expect(card()).toEqual([{ says: [REFUSED[0][3], "Your changes to buffer (far) are not saved. They are still here, marked unsaved."], offers: ["Reload…"] }]);
});

it("a change made by hand after an undo is refused as before", async () => {
  const now = await edited();
  await press("undo");
  await readAgain(now);
  await answer("PATCH", `${WORKFLOW}/steps/near`, { step: STEPS[0], applied: "active", editRevision: "three" });
  await readAgain(recipe("three", STEPS));
  await flush(() => { void edits().remove("far"); });
  await flush(() => w.pending("DELETE", `${WORKFLOW}/steps/far`)[0].refuse(...REFUSED[0][1]));
  await REFUSED[0][2](recipe("three", STEPS));
  expect(card()).toEqual([{ says: [REFUSED[0][3], "Your last change is not saved."], offers: ["Reload"] }]);
});
