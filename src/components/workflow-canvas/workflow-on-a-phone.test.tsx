import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import { SignedIn } from "../sharing/signed-in";
import { mountForm } from "../testing/field-host";
import type { WorkflowStep } from "../workflow-model";
import { WorkflowScreen } from "../WorkflowScreen";
import { buffer, joinByKey, note, stepOf } from "./canvas-fixtures";
import { useOutOfSight } from "./CanvasAside";
import { wire, type Wire } from "./fetch-wire";
import type { RunMember, WorkflowRun } from "./run-overlay";
import { useViewOnly } from "./view-only";
import { readWorkflowPage, type PageRead } from "./workflow-read";

/**
 * A workflow's page in a window of a phone's size: a list to read, whose
 * steps show their rows, and Run all with the question the canvas asks. It
 * changes nothing, and says why: the window is too narrow, or the workflow is
 * not the reader's to change. Whoever may run it still can.
 */

const canvas = vi.hoisted(() => ({ mounted: 0, seen: [] as { viewOnly: boolean; outOfSight: boolean }[] }));
vi.mock("next/navigation", () => ({ usePathname: () => "/workflows/w", useRouter: () => ({ push: () => {} }) }));
vi.mock("next/dynamic", async () => {
  const { useEffect } = await import("react");
  return { default: () => function Canvas() {
    const viewOnly = useViewOnly(), outOfSight = useOutOfSight();
    canvas.seen.push({ viewOnly, outOfSight });
    useEffect(() => { canvas.mounted++; }, []);
    return <div data-canvas="" />;
  } };
});
vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));
vi.mock("./workflow-read", async (original) => ({ ...(await original<typeof import("./workflow-read")>()), readWorkflowPage: vi.fn() }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: ({ subject }: { subject: { label: string } | null }) => (subject ? <p data-adding>{subject.label}</p> : null), tableSubject: (name: string | null) => (name === null ? null : { label: name }) }));
vi.mock("./WorkflowAssistantHost", () => ({ useWorkflowAssistant: () => ({ open: false, band: "two" }) }));
vi.mock("../sql/ResultTable", () => ({ ResultTable: ({ rows, emptyText }: { rows: { name: string }[]; emptyText?: string }) => <table>{rows.length ? rows.map((r) => <tbody key={r.name}><tr><td>{r.name}</td></tr></tbody>) : <tbody><tr><td>{emptyText}</td></tr></tbody>}</table> }));

const JONAS = { name: "Jonas Weber", sqlName: "jonas_weber" };
const LENA = { name: "Lena Brandt", sqlName: "lena" };

let form: ReturnType<typeof mountForm>;
let w: Wire;
let entry: Record<string, unknown>;
const size = (width: number, height: number) => Object.assign(form.document.documentElement, { clientWidth: width, clientHeight: height });
const resized = async (width: number, height: number) => {
  size(width, height);
  await act(async () => { (form.document.defaultView as unknown as { dispatchEvent: (e: object) => void }).dispatchEvent({ type: "resize" }); });
  await form.settle();
};
beforeEach(() => {
  canvas.mounted = 0;
  canvas.seen = [];
  form = mountForm();
  size(390, 844);
  entry = { __NA: true };
  Object.assign(form.document.defaultView!, { matchMedia: () => ({ matches: true }), history: { get state() { return entry; }, replaceState: (state: Record<string, unknown>) => { entry = state; }, back: () => {} } });
  w = wire();
  vi.stubGlobal("fetch", w.fetch);
  for (const slot of ["header-actions-right", "header-actions-left", "header-crumb-slot"]) {
    const el = form.document.createElement("div");
    el.setAttribute("id", slot);
    form.document.body.appendChild(el);
  }
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

const done = (id: string, over: Partial<WorkflowStep> = {}): Partial<WorkflowStep> => ({ output: { id: `t-${id}`, name: id }, conditions: ["current"], condition: "current", lastSuccessAt: "2026-01-01T10:00:00.000Z", ...over });
const listed = (name: string, rowCount: number, id = `t-${name}`) => ({ id, name, rowCount, geometryType: "POINT", geometryColumn: "geom", importedAt: "2026-01-01T10:00:00.000Z" });
const STEPS = [stepOf(joinByKey("rates", "near", "population"), 1, done("rates")), stepOf(buffer("near", "stops"), 0, done("near"))];
const member = (stepId: string, state: RunMember["state"]): RunMember => ({ stepId, ordinal: 0, operation: "buffer", name: stepId, state, jobId: null, stoppedBy: null, stoppedReason: null, output: null, attempt: null });
const run = (over: Partial<WorkflowRun> = {}): WorkflowRun => ({ id: "r", recipeId: "w", kind: "run_all", outcome: "completed", cancelled: false, startedAt: "2026-01-01T10:00:00.000Z", finishedAt: "2026-01-01T10:00:05.000Z", runner: { id: "a", ...JONAS } as unknown as WorkflowRun["runner"], members: [member("near", "succeeded"), member("rates", "succeeded")], ...over });

async function open(props: { viewOnly?: boolean; runs?: boolean } = {}, over: { steps?: WorkflowStep[]; owner?: typeof LENA; ownerDeactivated?: boolean; runs?: WorkflowRun[]; tables?: object[]; notes?: object[]; sources?: object } = {}) {
  const steps = over.steps ?? STEPS;
  vi.mocked(readWorkflowPage).mockResolvedValue({
    recipe: { id: "w", name: "Stops per person", owner: over.owner ?? JONAS, ownerDeactivated: over.ownerDeactivated ?? false, home: (over.owner ?? JONAS).sqlName, editRevision: "saved", projectId: null, origin: "workflow", createdAt: "now", updatedAt: "now", summary: { nodes: 2, sources: 2, liveOutputs: 2, status: "up_to_date", count: 0 }, steps },
    layout: { steps: {}, sources: over.sources ?? {}, notes: over.notes ?? [], updatedAt: over.sources ? "now" : null, editRevision: "saved" },
    tables: over.tables ?? [listed("stops", 40), listed("population", 12), listed("near", 40), listed("rates", 12)], operations: OPERATIONS,
  } as unknown as PageRead);
  await form.render(<SignedIn account={JONAS}><WorkflowScreen id="w" {...props} /></SignedIn>);
  await form.settle();
  w.pending("GET", "/api/recipes/w/runs")[0]?.ok({ runs: over.runs ?? [run()] });
  await form.settle();
}
const page = () => form.one("[data-workflow-reading]");
const steps = () => form.all("[data-step]");
const step = (id: string) => steps().find((s) => s.getAttribute("data-step") === id)!;
const opener = (id: string) => step(id).querySelector("button[aria-expanded]")!;
const answerRows = async (name: string, rows: string[]) => {
  w.pending("GET", `/api/tables/${name}`)[0].ok({ id: `t-${name}`, name, columns: [], preview: rows.map((r) => ({ name: r })), rowCount: rows.length, geometryColumn: null });
  await form.settle();
};
const NARROW = "Adding and changing steps needs a wider window.";

describe("a workflow on a phone", () => {
  it("is a list of its sources and of its steps in the order they run, with no canvas", async () => {
    await open();
    expect(form.document.body.getAttribute("data-phone-page")).toBe("whole");
    expect(form.one("h1").textContent).toBe("Stops per person");
    expect(form.one('[aria-label="Back"]').getAttribute("href")).toBe("/workflows");
    expect(form.all("[data-source]").map((s) => s.textContent)).toEqual(["stops40 rows", "population12 rows"]);
    expect(steps().map((s) => s.getAttribute("data-step"))).toEqual(["near", "rates"]);
    expect(opener("near").textContent).toContain("Buffer");
    expect(opener("near").textContent).toContain("up to date");
    expect(page().textContent).toContain("Completed · 2 steps");
    expect(page().textContent).toContain(NARROW);
    expect(canvas.mounted).toBe(0);
    // The canvas's own controls are not hidden somewhere under it.
    expect(form.one('[id="header-actions-left"]').childNodes).toHaveLength(0);
  });

  it("shows a step's rows at a tap, puts them away at the next, and leads to a map", async () => {
    await open();
    await form.press(opener("near"));
    expect(opener("near").getAttribute("aria-expanded")).toBe("true");
    expect(step("near").textContent).toContain("From stops");
    await answerRows("near", ["Main Street", "Harbour"]);
    expect(step("near").querySelectorAll("td").map((c) => c.textContent)).toEqual(["Main Street", "Harbour"]);
    await form.press(step("near").querySelectorAll("button").find((b) => b.textContent === "Add to a map")!);
    expect(form.one("[data-adding]").textContent).toBe("near");
    await form.press(opener("near"));
    expect(step("near").querySelectorAll("table")).toHaveLength(0);
  });

  it("keeps the open step as the phone is turned, and has it again after Back", async () => {
    await open();
    await form.press(opener("rates"));
    await resized(844, 390);
    expect(opener("rates").getAttribute("aria-expanded")).toBe("true");
    await form.render(<p>elsewhere</p>);
    await open();
    expect([opener("near"), opener("rates")].map((b) => b.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
  });

  it("asks the question the canvas asks, runs, says how far it is and can be cancelled", async () => {
    await open();
    await form.press(form.one('[data-run-action="run-all"]'));
    await form.settle();
    w.pending("POST", "/api/recipes/w/runs")[0].ok({ plan: { kind: "run_all", wide: true, members: ["near", "rates"] }, editRevision: "saved" });
    await form.settle();
    expect(form.one("[data-plan-list]").querySelectorAll("code").map((c) => c.textContent)).toEqual(["near", "rates"]);
    await form.press(form.one("[data-confirm-run]"));
    await form.settle();
    const started = run({ id: "r2", outcome: null, finishedAt: null, members: [member("near", "succeeded"), member("rates", "running")] });
    w.pending("POST", "/api/recipes/w/runs")[0].ok({ run: started, editRevision: "saved" });
    await form.settle();
    expect(page().textContent).toContain("Running step 2 of 2");
    expect(opener("rates").textContent).toContain("running");
    expect(form.one("[data-run-action]").textContent).toContain("Cancel");
  });

  it("says why a step failed in a sentence, with the database's own words behind Technical detail", async () => {
    const words = "Conversion Error: Could not convert string 'alex' to INT32";
    const attempt = { state: "failed", error: { code: "sql_error", message: words }, acceptedAt: "2026-01-01T10:00:00.000Z", startedAt: "2026-01-01T10:00:00.000Z", finishedAt: "2026-01-01T10:00:04.000Z", output: null } as const;
    await open({}, { runs: [run({ outcome: "failed", members: [{ ...member("near", "failed"), attempt }] })] });
    // The newest line is how the run ended, the next the step's.
    const line = page().querySelectorAll('li[data-level="error"]')[1];
    expect(line.textContent).toMatch(/ failed\. “alex” cannot be read as a whole number\./);
    expect(line.querySelector("details")!.textContent).toBe(`Technical detail${words}`);
  });

  it("lets a Viewer read and not run, and tells them so", async () => {
    await open({ viewOnly: true }, { owner: LENA });
    expect(form.all("[data-run-action]")).toHaveLength(0);
    expect(page().textContent).toContain("View only");
    // Not their window is in the way.
    expect(page().textContent).not.toContain(NARROW);
    await form.press(opener("near"));
    await answerRows("near", ["Main Street"]);
    expect(step("near").textContent).toContain("Main Street");
  });

  it("lets an Editor run a workflow whose owner is away, which nobody can change", async () => {
    await open({ viewOnly: true, runs: true }, { owner: LENA, ownerDeactivated: true });
    expect(form.one('[data-run-action="run-all"]').textContent).toContain("Run all");
    expect(page().textContent).toContain("Read-only for now");
    expect(page().textContent).not.toContain(NARROW);
  });

  it("tells of a table the reader does not have, a step that cannot run, and one without rows yet", async () => {
    const lost = [stepOf(buffer("near", "stops"), 0, { conditions: ["broken"], condition: "broken", missingInputs: [{ tableId: "x", tableName: "stops" }] })];
    await open({}, { steps: lost, tables: [listed("spare", 3)], runs: [], sources: { spare: { x: 0, y: 0 } } });
    expect(form.all("[data-source]").map((s) => s.textContent)).toEqual(["stopsNo longer available", "spare3 rows"]);
    expect(page().textContent).toContain("Read by no step");
    expect(opener("near").textContent).toContain("cannot run");
    await form.press(opener("near"));
    expect(step("near").textContent).toContain("stops is no longer available");
    expect(step("near").textContent).toContain("No rows yet");
    expect(page().textContent).toContain("Never run · 1 step");
  });

  it.each([["Jonas's own", JONAS, "not in the project", "This result is not in the project"], ["Lena's", LENA, "output not available", "You don’t see this result"]])("says of %s result out of reach why it is, in the row as in the step", async (_whose, runner, word, title) => {
    const hidden = [stepOf(buffer("near", "stops"), 0, done("near", { output: { id: "t-near", name: "near", runner }, conditions: ["output_unavailable"], condition: "output_unavailable" }))];
    await open({ viewOnly: true, runs: true }, { owner: LENA, steps: hidden, tables: [listed("stops", 40)] });
    expect(opener("near").querySelectorAll("span").map((s) => s.textContent)).toContain(word);
    await form.press(opener("near"));
    expect(step("near").querySelector("[data-hidden-result]")!.textContent).toContain(title);
  });

  it("carries the notes, with the step they stand beside", async () => {
    await open({}, { notes: [note({ text: "---\nlabel: Why\n---\nOnly stops **in use**." })], sources: {} });
    expect(form.one("[data-reading-note]").textContent).toBe("WhyOnly stops in use.");
  });

  it("puts the canvas out of the way in a window that gets narrow, and gives it back as it was", async () => {
    size(1280, 800);
    await open();
    expect([canvas.mounted, canvas.seen.at(-1)]).toEqual([1, { viewOnly: false, outOfSight: false }]);
    expect(form.all("[data-workflow-reading]")).toHaveLength(0);
    await resized(390, 844);
    expect(page().textContent).toContain(NARROW);
    // It is out of sight, which is not that the reader may not change it.
    expect(canvas.seen.at(-1)).toEqual({ viewOnly: false, outOfSight: true });
    expect(form.one("[data-canvas]").closest("[inert]")).not.toBeNull();
    await resized(1280, 800);
    expect([canvas.mounted, canvas.seen.at(-1)]).toEqual([1, { viewOnly: false, outOfSight: false }]);
    expect(form.one("[data-canvas]").closest("[inert]")).toBeNull();
    expect(form.document.body.hasAttribute("data-phone-page")).toBe(false);
  });
});
