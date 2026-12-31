import { act, useContext, useEffect, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { AddDataDialog } from "../AddDataDialog";
import { STALE_MESSAGE } from "../document-sequence";
import { SignedIn } from "../sharing/signed-in";
import { HostElement, HostEvent } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { WorkflowScreen } from "../WorkflowScreen";
import { sql, stepOf } from "./canvas-fixtures";
import type { CanvasStage } from "./CanvasStage";
import { wire, type Wire } from "./fetch-wire";
import { WorkflowCanvas } from "./WorkflowCanvas";
import { NoteActionsContext, type NoteActions } from "./note-actions";
import type { WorkflowStage } from "./WorkflowStage";
import { readWorkflowPage, type PageRead } from "./workflow-read";

/**
 * A window made narrow over a canvas somebody was working on. The list takes
 * its place, and the canvas stays under it, out of sight: nothing on it can
 * be pressed there, and nothing that was changed on it is lost, neither what
 * still has to be saved nor what could not be. The canvas, its panel and its
 * saves are the real ones; the library that lays the tiles out is not.
 */

const probe = vi.hoisted(() => ({
  flow: null as null | ComponentProps<typeof WorkflowStage>,
  notes: null as null | NoteActions,
  stage: null as null | ComponentProps<typeof CanvasStage>,
  add: null as null | ComponentProps<typeof AddDataDialog>,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w", useRouter: () => ({ push: () => {} }) }));
vi.mock("next/dynamic", () => ({ default: () => (props: ComponentProps<typeof WorkflowCanvas>) => <WorkflowCanvas {...props} /> }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => <a {...props} /> }));
vi.mock("./workflow-read", async (original) => ({ ...(await original<typeof import("./workflow-read")>()), readWorkflowPage: vi.fn() }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: (props: ComponentProps<typeof AddDataDialog>) => { probe.add = props; return null; } }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null, tableSubject: () => null }));
vi.mock("./WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }), WorkflowAssistantDoor: () => null, WorkflowAssistantPane: () => null }));
vi.mock("../builder/drawer/use-dry-run", async (original) => ({ ...(await original<typeof import("../builder/drawer/use-dry-run")>()), useDryRun: () => ({ state: "checking" }) }));
vi.mock("./CanvasPane", () => ({ CanvasPane: () => null }));
vi.mock("./CanvasStage", () => ({ CanvasStage: (props: ComponentProps<typeof CanvasStage>) => { probe.stage = props; return null; } }));
vi.mock("./CanvasResults", () => ({ CanvasResults: () => null }));
vi.mock("./CanvasGrid", () => ({ CanvasGrid: () => null }));
vi.mock("./CanvasMinimap", () => ({ CanvasMinimap: () => null }));
vi.mock("./NodeHint", () => ({ NodeHint: () => null }));
vi.mock("@xyflow/react", async (original) => {
  const flow = await original<typeof import("@xyflow/react")>();
  const updateNodeInternals = () => {};
  return {
    ...flow,
    useUpdateNodeInternals: () => updateNodeInternals,
    ReactFlow: function FlowHost(props: ComponentProps<typeof WorkflowStage>) {
      const store = flow.useStoreApi(), notes = useContext(NoteActionsContext), { nodes } = props;
      useEffect(() => { Object.assign(probe, { flow: props, notes }); if (nodes) store.getState().setNodes(nodes); });
      return null;
    },
  };
});

const JONAS = { name: "Jonas Weber", sqlName: "jonas" };
const LAYOUT = "/api/recipes/w/layout", STEP = "/api/recipes/w/steps/rates", RUNS = "/api/recipes/w/runs", NAME = "/api/recipes/w";
const NOTE = { id: "why", x: 380, y: 160, w: 200, h: 80, color: "yellow", text: "Only stops in use." };
const TYPED = "SELECT name, count(*) FROM stops GROUP BY 1";

let form: ReturnType<typeof mountForm>;
let w: Wire;
const hostBlur = HostElement.prototype.blur;
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const resized = async (width: number, height: number) => {
  Object.assign(form.document.documentElement, { clientWidth: width, clientHeight: height });
  await act(async () => { (form.document.defaultView as unknown as { dispatchEvent: (e: object) => void }).dispatchEvent({ type: "resize" }); });
  await form.settle();
};
const narrow = () => resized(740, 900);
const wide = () => resized(1280, 800);

beforeEach(async () => {
  Object.assign(probe, { flow: null, notes: null, stage: null, add: null });
  form = mountForm();
  // The page leaves a field by itself here, and React hears of it as from a browser.
  HostElement.prototype.blur = function (this: HostElement) {
    if (this.ownerDocument?.activeElement !== this) return;
    hostBlur.call(this);
    this.dispatchEvent(new HostEvent("focusout", { bubbles: true }));
  };
  // No dialog is open, and the host has no words for a place inside another.
  const { querySelector } = form.document;
  form.document.querySelector = (selector) => (selector.startsWith("[data-dialog-host] ") ? null : querySelector.call(form.document, selector));
  // Nothing is laid out here.
  Object.assign(HostElement.prototype, { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800 }) });
  Object.assign(form.document.documentElement, { clientWidth: 1280, clientHeight: 800 });
  let entry: object = { __NA: true };
  Object.assign(form.document.defaultView!, { setTimeout, clearTimeout, matchMedia: () => ({ matches: false }),
    history: { get state() { return entry; }, replaceState: (state: object) => { entry = state; }, back: () => {} } });
  vi.stubGlobal("Element", HostElement);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", () => 0); vi.stubGlobal("cancelAnimationFrame", () => {});
  w = wire();
  vi.stubGlobal("fetch", w.fetch);
  for (const slot of ["header-actions-right", "header-actions-left", "header-crumb-slot"]) {
    const el = form.document.createElement("div");
    el.setAttribute("id", slot);
    form.document.body.appendChild(el);
  }
  vi.mocked(readWorkflowPage).mockResolvedValue({
    recipe: { id: "w", name: "Stops per place", owner: JONAS, ownerDeactivated: false, home: "jonas", editRevision: "r1", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
      summary: { nodes: 1, sources: 1, liveOutputs: 0, status: "never_run", count: 1 }, steps: [stepOf(sql("rates", "stops"), 0)] },
    layout: { steps: { rates: { x: 400, y: 40 } }, sources: { stops: { x: 0, y: 40 } }, notes: [NOTE], updatedAt: "now", editRevision: "r1" },
    tables: [], operations: OPERATIONS,
  } as unknown as PageRead);
  await form.render(<SignedIn account={JONAS}><WorkflowScreen id="w" /></SignedIn>);
  await form.settle();
  w.pending("GET", RUNS)[0]?.ok({ runs: [] });
  await form.settle();
});
afterEach(() => {
  form.unmount();
  HostElement.prototype.blur = hostBlur;
  Reflect.deleteProperty(HostElement.prototype, "getBoundingClientRect");
  vi.unstubAllGlobals();
});

/** The library's words for what a hand does to a tile. */
const tile = (change: object) => act(async () => { probe.flow!.onNodesChange!([change as never]); });
const drag = async (id: string, position: { x: number; y: number }) => {
  await tile({ id, type: "position", position, dragging: true });
  await tile({ id, type: "position", position, dragging: false });
  await wait(100);
};
/** The server answers, and holds none of it when the page looks. */
const refused = async (method: string, path: string, status: number, code: string, message: string) => {
  await act(async () => { w.pending(method, path)[0].refuse(status, code, message); await w.unchanged("w", "r1"); });
  await form.settle();
};
const typeQuery = async (text = TYPED) => {
  await tile({ id: "rates", type: "select", selected: true });
  await form.typeIn(form.one('[data-param="sql"]'), text);
};
const reading = () => form.one("[data-workflow-reading]");
const said = (label: string) => reading().querySelectorAll("button").find((b) => b.textContent.trim() === label);
const tap = async (label: string) => {
  const button = said(label);
  if (!button) throw new Error(`no button says ${label} in: ${reading().textContent}`);
  await form.press(button);
  await form.settle();
};
const key = async (name: string, more: object = {}) => {
  await act(async () => { form.document.body.dispatchEvent(Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: name, ...more })); });
  await form.settle();
};

describe("somebody else saved a newer version", () => {
  it("asks before a reload drops what was typed and moved, and offers the text to copy", async () => {
    await drag("rates", { x: 640, y: 200 });
    await typeQuery();
    await refused("PUT", LAYOUT, 409, "stale_revision", STALE_MESSAGE);
    await narrow();
    expect(said("Reload") === undefined, "nothing goes without a question").toBe(true);
    expect(reading().textContent).toContain("Your changes to SQL step are not saved. They are still here in a wider window.");
    await tap("Reload…");
    expect(reading().textContent).toContain("Reload and drop your changes?");
    expect(reading().querySelectorAll("li").map((row) => row.textContent.trim())).toContain("SQL stepMoved. Query changed. Copy text");
    expect(vi.mocked(readWorkflowPage)).toHaveBeenCalledTimes(1);
  });
});

describe("a save that failed", () => {
  const fail = async () => {
    await typeQuery();
    await wait(450);
    await refused("PATCH", STEP, 500, "internal", "The server failed.");
  };

  it("is sent again from the list, and the workflow can run", async () => {
    await fail();
    await narrow();
    expect(reading().textContent).toContain("Couldn’t save your last change");
    await tap("Try again");
    const [again] = w.pending("PATCH", STEP);
    expect(again?.body).toMatchObject({ parameters: { sql: TYPED } });
    await act(async () => again.ok({ editRevision: "r2", applied: "active", step: { ...stepOf(sql("rates", "stops"), 0), parameters: { sql: TYPED, name: "rates" } } }));
    await form.settle();
    expect(reading().textContent).not.toContain("Couldn’t save your last change");
    await form.press(form.one('[data-run-action="run-all"]'));
    await form.settle();
    const [plan] = w.pending("POST", RUNS);
    expect(plan?.body).toEqual({ plan: true });
    await act(async () => plan.ok({ plan: { kind: "run_all", wide: false, members: ["rates"] }, editRevision: "r2" }));
    await form.settle();
    expect(reading().textContent).not.toContain("so nothing started");
    expect(w.pending("POST", RUNS)[0]?.body).toEqual({ members: ["rates"] });
  });

  it("is sent again although the canvas was locked by hand, which nobody can undo here", async () => {
    await fail();
    await act(async () => probe.stage!.onLock!());
    await narrow();
    await tap("Try again");
    expect(w.pending("PATCH", STEP)).toHaveLength(1);
  });
});

describe("what was still on its way", () => {
  it("is saved: the query that was typed a moment ago, and a tile that was just dropped", async () => {
    await typeQuery();
    await tile({ id: "rates", type: "position", position: { x: 640, y: 200 }, dragging: true });
    await tile({ id: "rates", type: "position", position: { x: 640, y: 200 }, dragging: false });
    await narrow();
    const [edit] = w.pending("PATCH", STEP);
    expect(edit?.body).toMatchObject({ parameters: { sql: TYPED } });
    await act(async () => edit.ok({ editRevision: "r2", applied: "active", step: { ...stepOf(sql("rates", "stops"), 0), parameters: { sql: TYPED, name: "rates" } } }));
    await wait(100);
    expect(w.pending("PUT", LAYOUT)[0]?.body).toMatchObject({ steps: { rates: { x: 640, y: 200 } } });
  });

  it("is placed on the canvas: a file whose import ends in the narrow window", async () => {
    await narrow();
    await act(async () => probe.add!.onTableCreated({ name: "ferries" } as never));
    await form.settle();
    expect(w.pending("PUT", LAYOUT)[0]?.body).toMatchObject({ sources: { ferries: expect.any(Object) } });
  });

  it("waits with that file where the canvas is locked by hand, until the reason can be read", async () => {
    await act(async () => probe.stage!.onLock!());
    await narrow();
    await act(async () => probe.add!.onTableCreated({ name: "ferries" } as never));
    await form.settle();
    expect(form.main.textContent).not.toContain("Unlock to edit.");
    await wide();
    expect(form.main.textContent).toContain("Unlock to edit.");
    expect(w.pending("PUT", LAYOUT)).toHaveLength(0);
  });

  it("is saved: the workflow's name that was being typed", async () => {
    await form.press(form.button("Stops per place"));
    await form.typeIn(form.one('[aria-label="Workflow name"]'), "Stops per district");
    await narrow();
    expect(w.pending("PATCH", NAME)[0]?.body).toEqual({ name: "Stops per district" });
  });
});

describe("a change the server has no time for", () => {
  const WAITS = "Not saved yet. Trying again…";
  /** Its answer, and that of the look whether it was stored all the same. */
  const busy = async (method: string, path: string) => {
    await act(async () => w.pending(method, path)[0].refuse(503, "later", "Come back later."));
    await form.settle();
  };
  const title = () => form.one("[data-phone-top]").querySelector("h1")!.textContent;

  it("is said to be not saved yet, in the words of the canvas", async () => {
    await typeQuery();
    await wait(450);
    await busy("PATCH", STEP);
    expect(form.one("[data-save-status-corner]").textContent).toContain(WAITS);
    await narrow();
    expect(reading().textContent).toContain(WAITS);
  });

  it("is told of too where it happens in the narrow window", async () => {
    await typeQuery();
    await narrow();
    expect(reading().textContent).not.toContain(WAITS);
    await busy("PATCH", STEP);
    expect(reading().textContent).toContain(WAITS);
  });

  it("is read as it was typed: the workflow's name", async () => {
    await form.press(form.button("Stops per place"));
    await form.typeIn(form.one('[aria-label="Workflow name"]'), "Stops per district");
    await narrow();
    await busy("PATCH", NAME);
    expect([title(), reading().textContent.includes(WAITS)]).toEqual(["Stops per district", true]);
  });

  it("gives way to the stored name once the server refused the new one", async () => {
    await form.press(form.button("Stops per place"));
    await form.typeIn(form.one('[aria-label="Workflow name"]'), "Stops per district");
    await narrow();
    expect(title()).toBe("Stops per district");
    await act(async () => w.pending("PATCH", NAME)[0].refuse(422, "invalid_name", "That name is taken."));
    await form.settle();
    expect(title()).toBe("Stops per place");
    expect(reading().textContent).toContain("Stops per district");
  });

  it("is read as it was typed: a note", async () => {
    await act(async () => probe.notes!.commit("why", "Only stops with a shelter.", "blur"));
    await wait(100);
    await narrow();
    const note = () => reading().querySelector("[data-reading-note]")!.textContent;
    await busy("PUT", LAYOUT);
    expect([note(), reading().textContent.includes(WAITS)]).toEqual(["Only stops with a shelter.", true]);
  });

  it("is read as it was typed after somebody else saved a newer version", async () => {
    await act(async () => probe.notes!.commit("why", "Only stops with a shelter.", "blur"));
    await wait(100);
    await refused("PUT", LAYOUT, 409, "stale_revision", STALE_MESSAGE);
    await narrow();
    expect(reading().querySelector("[data-reading-note]")!.textContent).toBe("Only stops with a shelter.");
  });
});

it("says over the list what a run waits for, and Cancel at the top lets it go", async () => {
  await typeQuery();
  await narrow();
  const top = () => form.one("[data-run-action]"), facts = () => reading().querySelectorAll("p")[0].textContent;
  await form.press(top());
  await form.settle();
  await act(async () => w.pending("POST", RUNS)[0].ok({ plan: { kind: "all", wide: false, members: ["rates"], steps: [{ stepId: "rates", runs: true }] }, editRevision: "r1" }));
  await wait(650);
  expect([facts(), top().textContent.trim()]).toEqual(["Waiting for your last change", "Cancel"]);
  await form.press(top());
  await form.settle();
  expect([facts(), top().textContent.trim()]).toEqual(["Never run · 1 step", "Run all"]);
});

describe("a change the server refused", () => {
  const WHY = "There is already a table called rates.";

  it("is told of in the opened step, with what is wrong", async () => {
    await typeQuery();
    await wait(450);
    await act(async () => w.pending("PATCH", STEP)[0].refuse(422, "name_taken", WHY));
    await narrow();
    await form.press(form.one('[data-step="rates"]').querySelector("button")!);
    await form.settle();
    expect(form.one('[data-step="rates"]').textContent).toContain(`The change typed for this step is not saved. ${WHY}`);
  });
});

describe("the canvas under the list", () => {
  it("takes no key, and is as it was in a window made wide again", async () => {
    await drag("rates", { x: 640, y: 200 });
    await act(async () => w.pending("PUT", LAYOUT)[0].ok({ editRevision: "r2", layout: { steps: { rates: { x: 640, y: 200 } }, sources: { stops: { x: 0, y: 40 } }, notes: [], updatedAt: "now", editRevision: "r2" } }));
    await tile({ id: "rates", type: "select", selected: true });
    await narrow();
    await key("z", { metaKey: true });
    await key("Escape");
    expect(w.pending("PUT", LAYOUT)).toHaveLength(0);
    expect(probe.flow!.nodesDraggable).toBe(false);
    await wide();
    expect(form.all('[data-param="sql"]')).toHaveLength(1);
    expect(probe.flow!.nodesDraggable).toBe(true);
    // The same key does take the move back where the canvas can be seen.
    await key("z", { metaKey: true });
    expect(w.pending("PUT", LAYOUT)[0]?.body).toMatchObject({ steps: { rates: { x: 400, y: 40 } } });
  });
});
