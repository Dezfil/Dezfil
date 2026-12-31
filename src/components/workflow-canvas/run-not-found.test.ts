import { afterEach, expect, it, vi } from "vitest";
vi.mock("react", async (original) => ({ ...await original<object>(), ...(await import("./hook-harness")).hookReact }));
import type { WorkflowListing } from "../workflow-model";
import { wire } from "./fetch-wire";
import { HookHarness } from "./hook-harness";
import type { LayoutRead } from "./placement";
import { useWorkflowRun } from "./use-workflow-run";
import { WorkflowDocument } from "./workflow-document";

/**
 * A run that was refused because something was not found asks the workflow what
 * it was. A change of the page's own can be on its way at that moment, and the
 * version it makes is not somebody else's.
 */

const RUNS = "/api/recipes/w/runs", WORKFLOW = "/api/recipes/w", STEP = `${WORKFLOW}/steps/near`;
const version = (editRevision: string) => ({ id: "w", editRevision, steps: [] }) as unknown as WorkflowListing;
let harness: HookHarness<ReturnType<typeof useWorkflowRun>> | null = null;
afterEach(() => { harness?.unmount(); harness = null; vi.unstubAllGlobals(); });

async function page() {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w");
  document.install(version("one"), { editRevision: "one" } as LayoutRead);
  harness = new HookHarness(() => useWorkflowRun("w", { settle: async () => null, onRecipeChanged: async () => true, onTablesChanged: async () => true, onRunSeen() {} }, document));
  w.pending("GET", RUNS)[0].ok({ runs: [] }); await w.settle();
  return { w, document, runner: harness.value };
}

it.each([["the page's own, and stays open", "two", null], ["somebody else's, and takes nothing more", "three", "changed"]])("a version that is newer after the change on its way was saved is %s", async (_, now, halted) => {
  const { w, document, runner } = await page();
  void document.request(STEP, { method: "PATCH", body: "{}" });
  const plan = runner.plan("near", true); await w.settle();
  w.pending("POST", RUNS)[0].refuse(404, "not_found", "The requested resource was not found."); await w.settle();
  expect(w.pending("GET", WORKFLOW)).toHaveLength(0);
  w.pending("PATCH", STEP)[0].ok({ editRevision: "two" }); await w.settle();
  w.pending("GET", WORKFLOW)[0].ok({ recipe: version(now) });
  expect(await plan).toMatchObject({ code: "not_found" });
  expect(document.halted?.kind ?? null).toBe(halted);
});

it("starts no run once the workflow turned out to be gone", async () => {
  const { w, document, runner } = await page();
  const first = runner.start({}); await w.settle();
  w.pending("POST", RUNS)[0].refuse(404, "not_found", "The requested resource was not found."); await w.settle();
  expect(runner.state.phase).toBe("starting");
  w.pending("GET", WORKFLOW)[0].refuse(404, "not_found", "The requested resource was not found.");
  expect(await first).toMatchObject({ kind: "refused", code: "not_found" });
  expect([document.halted?.kind, document.haltedStep, runner.state.phase]).toEqual(["gone", "run", "idle"]);
  expect(await runner.start({})).toMatchObject({ kind: "save_failed" });
  expect(w.calls.filter((call) => call.method === "POST")).toHaveLength(1);
});
