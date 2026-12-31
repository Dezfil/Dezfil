import { act, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import { SignedIn } from "../sharing/signed-in";
import { mountForm } from "../testing/field-host";
import type { WorkflowStep } from "../workflow-model";
import { WorkflowScreen } from "../WorkflowScreen";
import { buffer, joinByKey, stepOf } from "./canvas-fixtures";
import { wire, type Wire } from "./fetch-wire";
import type { NodeMember } from "./graph";
import { RunContext } from "./run-context";
import { RunActionsProvider } from "./RunActionsProvider";
import { RunWords } from "./RunDock";
import { RunSection } from "./RunSection";
import type { WorkflowCanvas } from "./WorkflowCanvas";
import { readWorkflowPage, type PageRead } from "./workflow-read";

/**
 * One step is run while the page's last change is still on its way. Its run
 * asks nothing first, so its panel says what the run waits for, and there and
 * in the header it can be cancelled: then no run comes, whenever the change is
 * saved.
 */

const probe = vi.hoisted(() => ({ canvas: null as unknown }));
vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w", useRouter: () => ({ push: () => {} }) }));
vi.mock("next/dynamic", () => ({ default: () => function Canvas(props: ComponentProps<typeof WorkflowCanvas>) {
  const { graph, runner, onRunFrom } = props;
  probe.canvas = props;
  return (
    <RunContext.Provider value={runner}><RunWords runner={runner} /><RunActionsProvider runner={runner} onRunFrom={onRunFrom}>
      {["near", "rates"].map((id) => <div key={id} data-panel={id}><RunSection member={graph.members.find((one) => one.id === id) as NodeMember} graph={graph} /></div>)}
    </RunActionsProvider></RunContext.Provider>
  );
} }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => <a {...props} /> }));
vi.mock("./workflow-read", async (original) => ({ ...(await original<typeof import("./workflow-read")>()), readWorkflowPage: vi.fn() }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null, tableSubject: () => null }));
vi.mock("./WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }) }));

const JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const NEAR = "/api/recipes/w/steps/near", WAITS = "Your last change is not saved yet. The run starts as soon as it is.";
const step = (id: string, write: Parameters<typeof stepOf>[0], ordinal: number): WorkflowStep => stepOf(write, ordinal, { output: { id: `t-${id}`, name: id } });
const STEPS = [step("near", buffer("near", "stops"), 0), step("rates", joinByKey("rates", "near", "population"), 1)];
const recipe = { id: "w", name: "Stops per person", owner: JONAS, ownerDeactivated: false, home: JONAS.sqlName, editRevision: "saved", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
  summary: { nodes: 2, sources: 2, liveOutputs: 2, status: "up_to_date", count: 0 }, steps: STEPS };

let form: ReturnType<typeof mountForm>, w: Wire;
beforeEach(async () => {
  form = mountForm();
  Object.assign(form.document.defaultView!, { matchMedia: () => ({ matches: true }), history: { state: {}, replaceState() {}, back() {} }, setTimeout, clearTimeout });
  Object.assign(form.document.documentElement, { clientWidth: 1280, clientHeight: 800 });
  w = wire();
  vi.stubGlobal("fetch", w.fetch);
  for (const slot of ["header-actions-right", "header-actions-left", "header-crumb-slot"]) {
    const el = form.document.createElement("div");
    el.setAttribute("id", slot);
    form.document.body.appendChild(el);
  }
  vi.mocked(readWorkflowPage).mockResolvedValue({ recipe, layout: { steps: {}, sources: {}, notes: [], updatedAt: null, editRevision: "saved" }, tables: [], operations: OPERATIONS } as unknown as PageRead);
  await form.render(<SignedIn account={JONAS}><WorkflowScreen id="w" /></SignedIn>);
  await form.settle();
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [] });
  await form.settle();
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); probe.canvas = null; });

const panel = (id: string) => form.one(`[data-panel="${id}"]`);
const inPanel = (id: string, words: string) => panel(id).querySelectorAll("button").find((b) => b.textContent.trim() === words);
const header = () => form.one("[data-run-action]");
const off = (button: { hasAttribute(name: string): boolean; getAttribute(name: string): string | null }) => button.hasAttribute("disabled") || button.getAttribute("aria-disabled") === "true";
const posts = () => w.calls.filter((call) => call.method === "POST").map((call) => call.path);
const stored = async () => { await act(async () => w.pending("PATCH", NEAR)[0].ok({ step: STEPS[0], applied: "active", editRevision: "later" })); await form.settle(); };
/** The words come only once the save has taken longer than one does. */
const later = () => act(async () => { await new Promise((next) => setTimeout(next, 650)); });
/** Changes the step, whose save gets no answer yet, and runs it. */
async function runWhileSaving() {
  const { edits } = probe.canvas as ComponentProps<typeof WorkflowCanvas>;
  await act(async () => { void edits.edit("near", { ...STEPS[0].parameters, distance: 250 }); });
  await form.press(inPanel("near", "Run again")!);
  await form.settle();
}

it("says what the run waits for, offers no other run meanwhile, and starts it once the change is saved", async () => {
  await runWhileSaving();
  expect(panel("near").textContent).not.toContain(WAITS);
  for (const [id, words] of [["near", "Run again"], ["near", "Run from here"], ["rates", "Run again"]]) expect(off(inPanel(id, words)!), `${id}: ${words}`).toBe(true);
  expect(off(header())).toBe(true);
  // A second press is not a second run.
  await form.press(inPanel("near", "Run again")!);
  await later();
  expect(panel("near").textContent).toContain(WAITS);
  // Whose run waits says so, not every panel.
  expect(panel("rates").textContent).not.toContain(WAITS);
  expect(form.one("[data-run-words]").textContent).toBe("Waiting for your last change");
  expect([posts(), header().textContent.trim(), off(header())]).toEqual([[], "Cancel", false]);
  await stored();
  expect(posts()).toEqual([`${NEAR}/run`]);
  expect([panel("near").textContent.includes(WAITS), inPanel("near", "Cancel")]).toEqual([false, undefined]);
});

it.each([["its panel", () => inPanel("near", "Cancel")!], ["the header", header]])("Cancel in %s means that no run comes, whenever the change is saved", async (_, cancel) => {
  await runWhileSaving();
  await later();
  await form.press(cancel());
  await form.settle();
  expect([panel("near").textContent.includes(WAITS), inPanel("near", "Cancel")]).toEqual([false, undefined]);
  expect([header().textContent.trim(), off(header()), off(inPanel("near", "Run again")!), off(inPanel("rates", "Run again")!)]).toEqual(["Run all", false, false, false]);
  expect(form.one("[data-run-words]").textContent).toBe("");
  // The step can be changed again at once.
  expect((probe.canvas as ComponentProps<typeof WorkflowCanvas>).runner.state.asked).toBeNull();
  await stored();
  await later();
  expect(posts()).toEqual([]);
  expect(form.all("[data-run-refusal]")).toHaveLength(0);
});

it("is cancelled without a word where the change was refused in the end", async () => {
  await runWhileSaving();
  await later();
  await form.press(inPanel("near", "Cancel")!);
  // The focus is where the run was asked for, not lost with the button.
  expect(form.document.activeElement).toBe(inPanel("near", "Run again"));
  await act(async () => w.pending("PATCH", NEAR)[0].refuse(400, "invalid_request", "A distance is more than 0 metres."));
  await form.settle();
  expect([posts(), form.all("[data-run-refusal]").length]).toEqual([[], 0]);
});

it("says it of Run all too, where one step runs and no question is asked", async () => {
  const { edits } = probe.canvas as ComponentProps<typeof WorkflowCanvas>;
  await act(async () => { void edits.edit("near", { ...STEPS[0].parameters, distance: 250 }); });
  await form.press(header());
  await form.settle();
  await act(async () => w.pending("POST", "/api/recipes/w/runs")[0].ok({ plan: { kind: "all", wide: false, members: ["near"], steps: [{ stepId: "near", runs: true }] }, editRevision: "saved" }));
  await form.settle();
  await later();
  expect([panel("near").textContent.includes(WAITS), header().textContent.trim()]).toEqual([true, "Cancel"]);
  await form.press(header());
  await stored();
  // The plan was asked for, and no run.
  expect([posts(), header().textContent.trim()]).toEqual([["/api/recipes/w/runs"], "Run all"]);
});
