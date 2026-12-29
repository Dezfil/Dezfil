import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import { SignedIn } from "../sharing/signed-in";
import { mountForm } from "../testing/field-host";
import type { WorkflowStep } from "../workflow-model";
import { WorkflowScreen } from "../WorkflowScreen";
import { buffer, stepOf } from "./canvas-fixtures";
import { wire, type Wire } from "./fetch-wire";
import { readWorkflowPage, type PageRead } from "./workflow-read";

/**
 * Run all on a workflow's page, of a workflow of one step: the plan is
 * narrow, so a run of one's own starts at once. On somebody else's workflow
 * the first one asks, for its results are the reader's own copies.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w" }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("./workflow-read", async (original) => ({ ...(await original<typeof import("./workflow-read")>()), readWorkflowPage: vi.fn() }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("./WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }) }));

const LENA = { name: "Lena Brandt", sqlName: "lena" };
const JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };

let form: ReturnType<typeof mountForm>;
let w: Wire;
beforeEach(() => {
  form = mountForm();
  w = wire();
  vi.stubGlobal("fetch", w.fetch);
  const actions = form.document.createElement("div");
  actions.setAttribute("id", "header-actions-right");
  form.document.body.appendChild(actions);
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

/** Open Lena's or Jonas's workflow as Jonas, press Run all, and have the
 * plan answer with the one step. */
async function runAll(owner: typeof LENA, over: Partial<WorkflowStep> = {}, wide = false) {
  const page = {
    recipe: { id: "w", name: "Rates", owner, home: owner.sqlName, editRevision: "saved", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now",
      summary: { nodes: 1, sources: 1, liveOutputs: 0, status: "never_run", count: 1 }, steps: [stepOf(buffer("rates", "roads"), 0, over)] },
    layout: { steps: {}, sources: {}, notes: [], updatedAt: null, editRevision: "saved" }, tables: [], operations: OPERATIONS,
  } as unknown as PageRead;
  vi.mocked(readWorkflowPage).mockResolvedValue(page);
  await form.render(<SignedIn account={JONAS}><WorkflowScreen id="w" /></SignedIn>);
  await form.settle();
  w.pending("GET", "/api/recipes/w/runs")[0].ok({ runs: [] });
  await form.settle();
  await form.press(form.one('[data-run-action="run-all"]'));
  await form.settle();
  w.pending("POST", "/api/recipes/w/runs")[0].ok({ plan: { kind: "run_all", wide, members: ["rates"] }, editRevision: "saved" });
  await form.settle();
}
const starts = () => w.calls.filter((c) => c.method === "POST").slice(1).map((c) => c.body);
const dialog = () => form.all("[data-run-confirm]");

describe("Run all of one step", () => {
  it("asks on somebody else's workflow before the reader's first copy, naming the dataset as theirs", async () => {
    await runAll(LENA, { output: { id: "t", name: "rates", runner: LENA }, conditions: ["current"] });
    expect(starts()).toEqual([]);
    expect(dialog()).toHaveLength(1);
    expect(form.one("[data-plan-list]").querySelectorAll("code").map((c) => c.textContent)).toEqual(["jonas_weber.rates"]);
    expect(form.one("[data-plan-copies]").textContent).toBe("The results are your own copies. Lena’s stay as they are, and so do the maps that use them.");
    expect(form.one("[data-plan-copies]").querySelector("b")!.textContent).toBe("The results are your own copies.");
    await form.press(form.one("[data-confirm-run]"));
    await form.settle();
    expect(starts()).toEqual([{ members: ["rates"] }]);
  });

  it("starts at once where the reader has a copy already", async () => {
    await runAll(LENA, { output: { id: "t", name: "rates", runner: JONAS }, conditions: ["current"] });
    expect(dialog()).toHaveLength(0);
    expect(starts()).toEqual([{ members: ["rates"] }]);
  });

  it("starts at once on one's own workflow, and a wide run of it asks as it did", async () => {
    await runAll(JONAS);
    expect(dialog()).toHaveLength(0);
    expect(starts()).toEqual([{ members: ["rates"] }]);
  });

  it("names the plain dataset and no copies when one's own workflow asks", async () => {
    await runAll(JONAS, {}, true);
    expect(form.one("[data-plan-list]").querySelectorAll("code").map((c) => c.textContent)).toEqual(["rates"]);
    expect(form.all("[data-plan-copies]")).toHaveLength(0);
  });
});
