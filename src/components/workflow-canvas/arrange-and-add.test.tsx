import { act, useEffect, useMemo, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { publishedMessage } from "@/lib/api/error-catalogue";
import { findOperation } from "@/lib/operations/catalog";
import { installDomHost } from "../testing/dom-host";
import { WorkflowScreen } from "../WorkflowScreen";
import type { WorkflowStep } from "../workflow-model";
import type { CanvasFurniture } from "./CanvasFurniture";
import type { CanvasPane } from "./CanvasPane";
import type { CanvasStage } from "./CanvasStage";
import { wire, type Wire } from "./fetch-wire";
import type { NodeMember } from "./graph";
import { WorkflowCanvas } from "./WorkflowCanvas";
import type { WorkflowStage } from "./WorkflowStage";
import { readWorkflowPage, type PageRead } from "./workflow-read";

/**
 * What the canvas owes a press: Arrange ends with the whole workflow in view,
 * however soon its save is answered, a tool just added is the one whose panel
 * is open, and a node that was not removed is said to be there. The canvas is mounted through its screen, so what
 * an answer does to the page is the page's own doing.
 */

const probe = vi.hoisted(() => ({
  stage: null as null | ComponentProps<typeof CanvasStage>,
  pane: null as null | ComponentProps<typeof CanvasPane>,
  furniture: null as null | ComponentProps<typeof CanvasFurniture>,
  fits: 0,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w" }));
vi.mock("next/dynamic", () => ({ default: () => (props: ComponentProps<typeof WorkflowCanvas>) => <WorkflowCanvas {...props} /> }));
vi.mock("./workflow-read", async importOriginal => ({ ...await importOriginal<typeof import("./workflow-read")>(), readWorkflowPage: vi.fn() }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("./WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }), WorkflowAssistantDoor: () => null }));
vi.mock("./CanvasFurniture", async importOriginal => ({
  ...await importOriginal<typeof import("./CanvasFurniture")>(),
  freeRectOf: () => ({ left: 0, top: 0, right: 1200, bottom: 800 }),
  CanvasFurniture: (props: ComponentProps<typeof CanvasFurniture>) => { probe.furniture = props; return null; },
}));
vi.mock("./CanvasPane", () => ({ CanvasPane: (props: ComponentProps<typeof CanvasPane>) => { probe.pane = props; return null; } }));
vi.mock("./CanvasStage", () => ({ CanvasStage: (props: ComponentProps<typeof CanvasStage>) => { probe.stage = props; return null; } }));
vi.mock("./CanvasResults", () => ({ CanvasResults: () => null }));
vi.mock("./CanvasGrid", () => ({ CanvasGrid: () => null }));
vi.mock("./CanvasMinimap", () => ({ CanvasMinimap: () => null }));
vi.mock("@xyflow/react", async importOriginal => {
  const flow = await importOriginal<typeof import("@xyflow/react")>();
  const updateNodeInternals = () => {};
  return {
    ...flow,
    useUpdateNodeInternals: () => updateNodeInternals,
    useReactFlow: () => {
      const real = flow.useReactFlow();
      return useMemo(() => ({ ...real, fitView: async () => { probe.fits++; return true; } }), [real]);
    },
    // The real store and hooks, without browser geometry or gestures.
    ReactFlow: function FlowHost({ nodes, children }: ComponentProps<typeof WorkflowStage>) {
      const store = flow.useStoreApi();
      useEffect(() => { if (nodes) store.getState().setNodes(nodes); }, [nodes, store]);
      return <div data-flow-host>{children}</div>;
    },
  };
});

const step = (id: string, ordinal: number, input: string): WorkflowStep => ({
  id, ordinal, operation: "buffer", parameters: { input, name: id }, proposedParameters: null, output: null, reads: [input], condition: "never_run",
  conditions: ["never_run"], causes: [], missingInputs: [], inputs: [], latestAttempt: null, lastSuccessAt: null,
} as unknown as WorkflowStep);
const tool = findOperation("buffer");
const page: PageRead = {
  recipe: { id: "w", name: "Shops", editRevision: "seen", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
    summary: { nodes: 2, sources: 1, liveOutputs: 0, status: "never_run", count: 2 }, steps: [step("near", 0, "shops"), step("far", 1, "near")] },
  // The first of them was dragged a long way to the left.
  layout: { steps: { near: { x: -2400, y: 40 }, far: { x: 480, y: 40 } }, sources: { shops: { x: 0, y: 40 } }, notes: [], updatedAt: null, editRevision: "seen" },
  tables: [], operations: [tool],
} as unknown as PageRead;

let w: Wire;
const cleanups: (() => void)[] = [];
const flush = async (work: () => unknown) => act(async () => { await work(); await setImmediate(); });
beforeEach(async () => {
  Object.assign(probe, { stage: null, pane: null, furniture: null, fits: 0 });
  const host = installDomHost();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // The clock is the test runner's; nothing here is painted, so no frame comes.
  Object.assign(host.window, { setTimeout, clearTimeout });
  vi.stubGlobal("requestAnimationFrame", () => 0); vi.stubGlobal("cancelAnimationFrame", () => {});
  const container = host.document.createElement("div"); host.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  vi.mocked(readWorkflowPage).mockResolvedValue(page);
  w = wire(); vi.stubGlobal("fetch", w.fetch);
  await flush(() => root.render(<WorkflowScreen id="w" />));
});
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup());
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

const answerLayout = async (editRevision: string) => {
  const [put] = w.pending("PUT", "/api/recipes/w/layout");
  await flush(() => put.ok({ editRevision, layout: { ...(put.body as object), updatedAt: "now", editRevision } }));
};
const glide = () => flush(() => new Promise(done => setTimeout(done, 400)));

it("fits the arranged workflow once its save is answered while the tiles still move", async () => {
  await flush(() => probe.stage!.onArrange!());
  await answerLayout("arranged");
  await glide();
  expect(probe.fits).toBe(1);
});

it("selects the tool just added and opens its panel, also beside another one that was open", async () => {
  await flush(() => probe.furniture!.onSelect("near"));
  expect(probe.furniture!.selected?.id).toBe("near");
  await flush(() => probe.pane!.onAddTool(tool, null));
  const added = step("added", 2, "near");
  await flush(() => w.pending("POST", "/api/recipes/w/steps")[0].ok({ editRevision: "added", step: added }));
  await flush(() => w.pending("GET", "/api/recipes/w")[0].ok({ recipe: { ...page.recipe, editRevision: "added", steps: [...page.recipe.steps, added] } }));
  for (const read of w.pending("GET", "/api/recipes/w/layout")) await flush(() => read.ok({ layout: { ...page.layout, editRevision: "added" } }));
  expect(probe.furniture!.selected?.id).toBe("added");
  // Chosen once: the next answer leaves the person where they went since.
  await flush(() => probe.furniture!.onSelect("far"));
  await answerLayout("placed");
  expect(probe.furniture!.selected?.id).toBe("far");
});

it("says of a node that was not removed that it is still there, why, and what comes first", async () => {
  await flush(() => probe.furniture!.onSelect("far"));
  await flush(() => probe.furniture!.onRemove(probe.furniture!.selected as NodeMember));
  await flush(() => document.querySelector<HTMLButtonElement>("[data-confirm-remove]")!.click());
  await flush(() => w.pending("DELETE", "/api/recipes/w/steps/far")[0].refuse(409, "stale_revision", publishedMessage("stale_revision")));
  expect(document.querySelector("[data-canvas-notice]")!.textContent).toBe("Buffer was not removed. There is a newer version of this workflow. Reload it first.");
});
