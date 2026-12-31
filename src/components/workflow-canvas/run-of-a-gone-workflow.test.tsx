import { act } from "react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import { SignedIn } from "../sharing/signed-in";
import { mountForm } from "../testing/field-host";
import type { WorkflowStep } from "../workflow-model";
import { WorkflowScreen } from "../WorkflowScreen";
import { buffer, joinByKey, stepOf } from "./canvas-fixtures";
import { CanvasSaveStatus } from "./CanvasSaveStatus";
import { wire, type Wire } from "./fetch-wire";
import type { NodeMember } from "./graph";
import { RunContext } from "./run-context";
import { RunActionsProvider } from "./RunActionsProvider";
import { RunSection } from "./RunSection";
import type { WorkflowCanvas } from "./WorkflowCanvas";
import { readWorkflowPage, type PageRead } from "./workflow-read";

/**
 * A run is asked for on a page whose workflow is not there any more: somebody
 * deleted it, or it is no longer shared with this person. The page then says
 * what it says after a refused change, once, with the way back, and starts no
 * run any more. So it is on the canvas, in a node's panel and on a phone.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w", useRouter: () => ({ push: () => {} }) }));
// The canvas's own corner and the foot of an open node's panel, without the drawing.
vi.mock("next/dynamic", () => ({ default: () => function Canvas({ graph, runner, onRunFrom }: ComponentProps<typeof WorkflowCanvas>) {
  const member = graph.members.find((one) => one.id === "near") as NodeMember;
  return (
    <RunContext.Provider value={runner}><RunActionsProvider runner={runner} onRunFrom={onRunFrom}>
      <CanvasSaveStatus />
      <RunSection member={member} graph={graph} />
    </RunActionsProvider></RunContext.Provider>
  );
} }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => <a {...props} /> }));
vi.mock("./workflow-read", async (original) => ({ ...(await original<typeof import("./workflow-read")>()), readWorkflowPage: vi.fn() }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null, tableSubject: () => null }));
vi.mock("./WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }) }));

const JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const RUNS = "/api/recipes/w/runs", WORKFLOW = "/api/recipes/w";
const NOT_FOUND = [404, "not_found", "The requested resource was not found."] as const;
const GONE = "This workflow is no longer available", NOT_STARTED = "The run didn’t start.";
const step = (id: string, write: Parameters<typeof stepOf>[0], ordinal: number): WorkflowStep => stepOf(write, ordinal, { output: { id: `t-${id}`, name: id } });
const STEPS = [step("near", buffer("near", "stops"), 0), step("rates", joinByKey("rates", "near", "population"), 1)];
const recipe = { id: "w", name: "Stops per person", owner: JONAS, ownerDeactivated: false, home: JONAS.sqlName, editRevision: "saved", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
  summary: { nodes: 2, sources: 2, liveOutputs: 2, status: "up_to_date", count: 0 }, steps: STEPS };

let form: ReturnType<typeof mountForm>, w: Wire;
beforeEach(() => {
  form = mountForm();
  Object.assign(form.document.defaultView!, { matchMedia: () => ({ matches: true }), history: { state: {}, replaceState() {}, back() {} } });
  w = wire();
  vi.stubGlobal("fetch", w.fetch);
  for (const slot of ["header-actions-right", "header-actions-left", "header-crumb-slot"]) {
    const el = form.document.createElement("div");
    el.setAttribute("id", slot);
    form.document.body.appendChild(el);
  }
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

async function open(where: "canvas" | "phone") {
  Object.assign(form.document.documentElement, where === "phone" ? { clientWidth: 390, clientHeight: 844 } : { clientWidth: 1280, clientHeight: 800 });
  vi.mocked(readWorkflowPage).mockResolvedValue({ recipe, layout: { steps: {}, sources: {}, notes: [], updatedAt: null, editRevision: "saved" }, tables: [], operations: OPERATIONS } as unknown as PageRead);
  await form.render(<SignedIn account={JONAS}><WorkflowScreen id="w" /></SignedIn>);
  await form.settle();
  w.pending("GET", RUNS)[0]?.ok({ runs: [] });
  await form.settle();
}
const named = (words: string) => form.all("button").find((b) => b.textContent.trim() === words)!;
const press = async (words: string) => { await form.press(named(words)); await form.settle(); };
const refuse = async (method: string, path: string, [status, code, message]: readonly [number, string, string]) => {
  const [asked] = w.pending(method, path);
  expect(asked, `${method} ${path}`).toBeDefined();
  await act(async () => asked.refuse(status, code, message));
  await form.settle();
};
const answer = async (now: object) => {
  const [asked] = w.pending("GET", WORKFLOW);
  expect(asked, `GET ${WORKFLOW}`).toBeDefined();
  await act(async () => asked.ok({ recipe: now }));
  await form.settle();
};
/** Asks for a run of everything and answers its question. */
const confirmAll = async () => {
  await press("Run all");
  await act(async () => w.pending("POST", RUNS)[0].ok({ plan: { kind: "run_all", wide: true, members: ["near", "rates"] }, editRevision: "saved" }));
  await form.settle();
  await form.press(form.one("[data-confirm-run]"));
  await form.settle();
};
const cards = () => form.all("[data-state-card]").map((card) => ({ says: card.querySelectorAll("p").map((p) => p.textContent), offers: card.querySelectorAll("button").map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()) }));
const hint = (words: string) => [named(words).hasAttribute("disabled"), named(words).getAttribute("data-hint")];

describe("a run of a workflow that is not there any more", () => {
  it.each([
    ["Run all", "canvas", RUNS], ["Run again", "canvas", "/api/recipes/w/steps/near/run"], ["Run from here", "canvas", RUNS], ["Run all", "phone", RUNS],
  ] as const)("%s, on the %s: says that the workflow is gone and leads back to the list, and nothing runs any more", async (words, where, path) => {
    await open(where);
    await press(words);
    await refuse("POST", path, NOT_FOUND);
    // A refusal says little, so the workflow itself is asked.
    await refuse("GET", WORKFLOW, NOT_FOUND);
    expect(cards()).toEqual([{ says: [GONE, NOT_STARTED], offers: ["Go to Workflows"] }]);
    // Nothing else on the page says it in other words.
    expect(form.document.body.textContent).not.toContain("This is no longer available");
    for (const run of where === "canvas" ? ["Run all", "Run again", "Run from here"] : ["Run all"]) {
      expect(hint(run), run).toEqual([true, `${GONE}.`]);
      await press(run);
    }
    expect(w.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("says it too where the workflow went while the question about the run was open", async () => {
    await open("canvas");
    await confirmAll();
    await refuse("POST", RUNS, NOT_FOUND);
    await refuse("GET", WORKFLOW, NOT_FOUND);
    expect(form.all("[data-run-confirm]")).toHaveLength(0);
    expect(cards()).toEqual([{ says: [GONE, NOT_STARTED], offers: ["Go to Workflows"] }]);
  });
});

it.each([["is gone", NOT_FOUND, GONE, "Go to Workflows"], ["is closed to changes", [403, "forbidden", "You are a Viewer here, so you can look but not run it."] as const, "You can no longer edit this workflow", "Reload"]])("closes the question, and leaves the card, where the workflow %s as the question plans again", async (_, refusal, title, way) => {
  await open("canvas");
  await confirmAll();
  await refuse("POST", RUNS, [409, "plan_changed", "What it would run changed."]);
  // The page reads the workflow again before it plans, so that the question names what is there.
  for (const read of w.pending("GET", /^\/api\/recipes\/w(\/layout)?$/)) await act(async () => read.refuse(...NOT_FOUND));
  await form.settle();
  await refuse("POST", RUNS, refusal);
  if (refusal[0] === 404) await refuse("GET", WORKFLOW, NOT_FOUND);
  expect(form.all("[data-run-confirm]")).toHaveLength(0);
  expect(cards()).toEqual([{ says: [title, NOT_STARTED], offers: [way] }]);
});

it.each([["Run again", "/api/recipes/w/steps/near/run"], ["Run from here", RUNS]])("%s on a step that somebody removed says so, and offers the workflow without it", async (words, path) => {
  await open("canvas");
  await press(words);
  await refuse("POST", path, NOT_FOUND);
  // Asked of the run's refusal, and then of who saved the newer version.
  await answer({ ...recipe, editRevision: "newer", steps: [STEPS[1]] });
  await answer({ ...recipe, editRevision: "newer", steps: [STEPS[1]] });
  expect(cards()).toEqual([{ says: ["The step “Buffer” was removed", NOT_STARTED], offers: ["Reload"] }]);
});

describe("where the workflow is there and something the run needs is not", () => {
  const MISSING = [404, "not_found", 'The input "stops" is not a table in this workspace.'] as const;

  it.each([["there", async () => answer(recipe)], ["not to be reached now", async () => { await act(async () => w.pending("GET", WORKFLOW)[0].cut()); await form.settle(); }]])("says what is missing, and every run stays on, with the workflow %s", async (_, asked) => {
    await open("canvas");
    await press("Run again");
    await refuse("POST", "/api/recipes/w/steps/near/run", MISSING);
    await asked();
    expect(cards()).toEqual([]);
    expect(form.one("[data-run-refusal]").textContent).toContain(MISSING[2]);
    for (const run of ["Run all", "Run again", "Run from here"]) expect(hint(run), run).toEqual([false, null]);
  });

  it("says that somebody saved a newer version where a step of the confirmed run was taken out", async () => {
    await open("canvas");
    await confirmAll();
    await refuse("POST", RUNS, NOT_FOUND);
    const newer = { ...recipe, editRevision: "newer", steps: [STEPS[0]], lastChangedAt: "2026-12-30T10:00:00Z", lastChangedBy: { name: "Lena Roth", sqlName: "lena_roth" } };
    await answer(newer);
    await answer(newer);
    expect(cards()).toEqual([{ says: ["Lena saved a newer version of this workflow", NOT_STARTED], offers: ["Reload"] }]);
  });
});

it("says of a run by somebody who was made a Viewer that they can no longer edit the workflow", async () => {
  await open("canvas");
  await press("Run all");
  await refuse("POST", RUNS, [403, "forbidden", "You are a Viewer here, so you can look but not run it."]);
  expect(cards()).toEqual([{ says: ["You can no longer edit this workflow", NOT_STARTED], offers: ["Reload"] }]);
  expect(hint("Run all")).toEqual([true, "You can no longer edit this workflow."]);
});

it("says once that a newer version kept a run from starting, and of no change that it is not saved", async () => {
  await open("canvas");
  await press("Run again");
  await refuse("POST", "/api/recipes/w/steps/near/run", [409, "stale_revision", "This item has changed. Reload it before trying again."]);
  await answer({ ...recipe, editRevision: "newer", lastChangedAt: "2026-12-30T10:00:00Z", lastChangedBy: { name: "Lena Roth", sqlName: "lena_roth" } });
  expect(cards()).toEqual([{ says: ["Lena saved a newer version of this workflow", NOT_STARTED], offers: ["Reload"] }]);
  expect(form.all("[data-run-refusal]")).toHaveLength(0);
});

it("keeps a refusal that says nothing of the workflow as it was, with every run still offered", async () => {
  await open("canvas");
  await press("Run all");
  await refuse("POST", RUNS, [409, "run_in_flight", "A run is in flight."]);
  expect(cards()).toEqual([{ says: ["The run didn’t start", "A run is in flight."], offers: ["Close"] }]);
  expect(hint("Run all")).toEqual([false, null]);
});
