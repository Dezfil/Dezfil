import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { WorkflowStep } from "../workflow-model";
import { stepOf } from "./canvas-fixtures";
import { canvasGraph, type NodeMember } from "./graph";
import { stepFacts } from "./node-facts";
import { NodePanel } from "./NodePanel";
import { RunActionsProvider } from "./RunActionsProvider";
import { RunContext } from "./run-context";
import type { WorkflowRunner } from "./use-workflow-run";
import { viewerWords } from "@/lib/refusal-words";
import { ViewOnly } from "./view-only";
import { WorkflowFactsProvider, useWorkflowFacts } from "./workflow-facts";

/**
 * The node panel of whoever reads the canvas and cannot edit it: the
 * settings as names and values in the form's own words, and nothing that
 * can only be done by somebody who may change them. And, in either panel,
 * a result that is there and not the reader's to see, and whose a result
 * is on somebody else's workflow.
 */

const asked = vi.hoisted(() => ({ dryRun: 0, columns: 0 }));
vi.mock("../builder/drawer/use-dry-run", async (original) => ({
  ...(await original<typeof import("../builder/drawer/use-dry-run")>()),
  useDryRun: () => { asked.dryRun += 1; return { state: "checking" }; },
}));
vi.mock("../builder/drawer/use-operations", async (original) => ({
  ...(await original<typeof import("../builder/drawer/use-operations")>()),
  useTableColumns: () => { asked.columns += 1; return { columns: null, error: null }; },
}));
vi.mock("./use-panel-draft", () => ({
  usePanelDraft: ({ effective }: { effective: Record<string, unknown> }) =>
    ({ values: effective, refusals: {}, set: vi.fn(), discard: vi.fn(), sent: effective, setInvalid: vi.fn() }),
}));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null, tableSubject: () => null }));

const step = (operation: string, parameters: Record<string, unknown>, over: Partial<WorkflowStep> = {}) =>
  stepOf({ id: "s", operation, parameters, reads: over.reads }, 0, over);
const factsOf = (s: WorkflowStep) => stepFacts(s, OPERATIONS.find((o) => o.id === s.operation) ?? null);
const lines = (facts: { name: string; value: string }[]) => facts.map((f) => `${f.name}: ${f.value}`);

const LENA = { id: "u-lena", name: "Lena Brandt", sqlName: "lena" };
type How = { mayEdit?: boolean; runs?: boolean; owner?: typeof LENA | null; lockReason?: string | null };

function WithOwner({ owner, children }: { owner: typeof LENA | null; children: React.ReactNode }) {
  const facts = useWorkflowFacts();
  return <WorkflowFactsProvider value={{ ...facts, owner, reader: "omar" }}>{children}</WorkflowFactsProvider>;
}

function panel(s: WorkflowStep, { mayEdit = false, runs = false, owner = LENA, lockReason }: How = {}): string {
  const graph = canvasGraph({ steps: [s], layout: { steps: {}, sources: {} }, tables: [], operations: OPERATIONS });
  const runner = { state: { runs: [], active: null, phase: "idle", ended: null, readFailure: null, overlaid: false } } as unknown as WorkflowRunner;
  return renderToStaticMarkup(
    <WithOwner owner={owner}>
      <ViewOnly value={!mayEdit} runs={runs}>
        <RunContext.Provider value={runner}>
          <RunActionsProvider runner={runner} onRunFrom={() => {}}>
            <NodePanel recipeId="w" member={graph.members.find((m) => m.id === "s") as NodeMember} graph={graph} operations={OPERATIONS}
              tables={[]} onClose={() => {}} onRemove={() => {}} lockReason={lockReason === undefined ? (mayEdit ? null : viewerWords()) : lockReason} />
          </RunActionsProvider>
        </RunContext.Provider>
      </ViewOnly>
    </WithOwner>,
  );
}

const NEARBY = { input: "schools", mask: "crossings", relation: "within_distance", negate: false, distance: 150, name: "safe_schools" };

describe("a step's facts", () => {
  it("name the inputs and the settings as the form does, with a distance in its unit and a switch as Yes or No", () => {
    const { inputs, settings, query } = factsOf(step("filter_by_location", NEARBY));
    expect(lines(inputs)).toEqual(["Features to filter: schools", "Features to test against: crossings"]);
    expect(lines(settings)).toEqual(["Relation: They are within a distance", "Keep those that do not match: No", "Distance: 150 m"]);
    expect(query).toBeNull();
    expect(lines(factsOf(step("filter_by_location", { ...NEARBY, negate: true })).settings)).toContain("Keep those that do not match: Yes");
    expect(lines(factsOf(step("isochrone", { input: "schools", mode: "walking", bands: [5, 10], name: "reach" })).settings))
      .toContain("Bands: 5, 10 min");
  });

  it("leave out what is not set and what the other settings make no question of", () => {
    expect(lines(factsOf(step("filter_by_location", { ...NEARBY, relation: "within" })).settings)).toEqual(["Relation: It is inside the other", "Keep those that do not match: No"]);
    const bare = factsOf(step("filter_by_location", { input: "schools", mask: null, relation: "intersects", negate: undefined, name: "x" }));
    expect(lines(bare.inputs)).toEqual(["Features to filter: schools"]);
    expect(lines(bare.settings)).toEqual(["Relation: They touch or overlap", "Keep those that do not match: No"]);
    expect(factsOf(step("group_summarize", { input: "crashes", group_by: [], aggregates: [], name: "x" })).settings).toEqual([]);
  });

  it("are the settings the next run would use, with the defaults it gives to what was never written", () => {
    const edited = step("filter_by_location", NEARBY, { proposedParameters: { ...NEARBY, distance: 300 } });
    expect(lines(factsOf(edited).settings)).toContain("Distance: 300 m");
    // Written through the API without its comparison, and run as "equals".
    const open = { input: "tickets", field: "status", value: "open", name: "open_tickets" };
    const filled = ["Field: status", "Comparison: is", "Value: open"];
    expect(lines(factsOf(step("filter_rows", open)).settings)).toEqual(filled);
    expect(lines(factsOf(step("filter_rows", { ...open, comparison: "" })).settings)).toEqual(filled);
    expect(lines(factsOf(step("filter_rows", { ...open, comparison: "is_null" })).settings)).toEqual(["Field: status", "Comparison: is empty"]);
  });

  it("set the names SQL uses apart from words, and keep a query for itself", () => {
    const grouped = factsOf(step("group_summarize", { input: "crashes", group_by: ["street", "city"], aggregates: [{ aggregate: "count", as: "collisions" }], name: "x" }));
    expect(grouped.settings.map((f) => [f.key, f.value, f.sql])).toEqual([["group_by", "street, city", true], ["aggregates", "count as collisions", true]]);
    expect(factsOf(step("filter_by_location", NEARBY)).settings.map((f) => f.sql)).toEqual([false, false, false]);
    expect(factsOf(step("sql_step", { sql: "SELECT 1", name: "x" }))).toEqual({ inputs: [], settings: [], query: "SELECT 1" });
  });
});

describe("the node panel of a workflow the reader cannot edit", () => {
  it("shows the facts and no form, asks for no dry run and no columns", () => {
    asked.dryRun = asked.columns = 0;
    const html = panel(step("filter_by_location", NEARBY));
    expect(html).toContain('data-facts="true"');
    expect(html).toContain('data-fact="distance"><dt>Distance</dt><dd>150 m</dd>');
    expect(html).not.toMatch(/<(select|input|textarea|fieldset)/);
    expect(html).not.toContain("data-remove-node");
    expect(html).not.toContain("data-lock-reason");
    expect(html).not.toContain(viewerWords());
    expect(html).toContain('data-last-run="true">no successful run<');
    expect(asked).toEqual({ dryRun: 0, columns: 0 });
  });

  it("shows a query as text beside what it reads, without telling the reader to change it", () => {
    const html = panel(step("sql_step", { sql: "SELECT name FROM parks", name: "named" }, { reads: ["parks"] }));
    expect(html.replace(/<[^>]+>/g, "")).toContain("SELECT name FROM parks");
    expect(html).toContain('aria-label="Reads"');
    expect(html).not.toContain("Change the query");
    expect(html).not.toContain("<textarea");
  });

  it("says an edit waits for a run, with its old and new values, and offers no way to discard it", () => {
    const edited = step("filter_by_location", NEARBY, { proposedParameters: { ...NEARBY, distance: 300 } });
    const read = panel(edited);
    expect(read).toContain('data-callout="edited"');
    expect(read).toContain("Edited. Run to apply.");
    expect(read).not.toContain("data-discard-edit");
    expect(panel(edited, { mayEdit: true })).toContain("data-discard-edit");
  });

  it("has the foot only where the reader may run it", () => {
    expect(panel(step("filter_by_location", NEARBY))).not.toContain("data-run-section");
    expect(panel(step("filter_by_location", NEARBY), { runs: true })).toContain("data-run-section");
  });

  it("is the form, held with its reason, for an editor who has locked the canvas", () => {
    const html = panel(step("filter_by_location", NEARBY), { mayEdit: true, runs: true, lockReason: "The canvas is locked." });
    expect(html).not.toContain("data-facts");
    expect(html).toContain("The canvas is locked.");
    expect(html).toContain("<fieldset");
    expect(html).toContain('data-param="distance"');
  });
});

describe("a result the reader cannot see", () => {
  const hidden = step("filter_by_location", NEARBY, { condition: "output_unavailable", conditions: ["output_unavailable"], lastSuccessAt: null });

  it.each([["the facts", false], ["the form", true]])("is said in %s, with whom to ask", (_, mayEdit) => {
    const html = panel(hidden, { mayEdit });
    expect(html).toContain("data-hidden-result");
    expect(html).toContain("You don’t see this result");
    expect(html).toContain("It is not shared with you. Ask Lena, who owns this workflow.");
    // It has run, and nothing here says otherwise.
    expect(html).not.toContain("no successful run");
    expect(html).not.toContain("data-last-run");
  });

  it("names nobody where the owner is not known", () => {
    const html = panel(hidden, { owner: null });
    expect(html).toContain("It is not shared with you.");
    expect(html).not.toContain("Ask ");
  });

  it("is said of the reader's own that never got into the project, with what to do", () => {
    const html = panel({ ...hidden, output: { id: "t", name: "safe_schools", runner: { name: "Omar Haddad", sqlName: "omar" } } });
    expect(html).toContain("This result is not in the project");
    expect(html).toContain("“safe_schools” is yours. Add it to the project of this workflow, so that the next steps can read it.");
    expect(html).not.toContain("Ask Lena");
  });

  it("is not said of a step whose result the reader sees, or that never ran", () => {
    expect(panel(step("filter_by_location", NEARBY))).not.toContain("data-hidden-result");
    expect(panel(step("filter_by_location", NEARBY, { output: { id: "t", name: "safe_schools" }, conditions: ["current"], condition: "current" }))).not.toContain("data-hidden-result");
  });
});

describe("whose a result is", () => {
  const OMAR = { name: "Omar Haddad", sqlName: "omar" };
  const made = (runner: { name: string; sqlName: string }) => step("filter_by_location", NEARBY, {
    output: { id: `t_${runner.sqlName}`, name: "safe_schools", runner }, conditions: ["current"], lastSuccessAt: new Date().toISOString(),
    otherOutputs: runner === OMAR ? [{ id: "t_lena", name: "safe_schools", runner: LENA }] : [],
  });
  const output = (html: string) => html.slice(html.indexOf("data-output-facts"));

  it.each([["the facts", false], ["the form", true]])("is the reader's own in %s, by its name in their space, after a run of theirs", (_, mayEdit) => {
    const html = output(panel(made(OMAR), { mayEdit, runs: true }));
    expect(html).toContain(">omar.safe_schools<");
    expect(html).toContain('<dt>Belongs to</dt><dd data-belongs-to="true">You</dd>');
    expect(html).toContain("Your own copy. Lena’s result has the same name and stays as it is.");
  });

  it("is the owner's as it was before that, with what a run makes for whoever may run it", () => {
    const html = output(panel(made(LENA), { runs: true }));
    expect(html).toContain(">safe_schools<");
    expect(html).not.toContain("omar.");
    expect(html).not.toContain("Belongs to");
    expect(html).toContain("A run makes your own copy. Lena’s result stays as it is.");
    expect(panel(made(LENA))).not.toContain("own copy");
  });

  it("is said in the form of a node that made nothing yet", () => {
    expect(panel(step("filter_by_location", NEARBY), { mayEdit: true, runs: true })).toContain("A run makes your own copy. Lena’s results stay as they are.");
  });

  it("is not said on one's own workflow", () => {
    const html = panel(made(OMAR), { mayEdit: true, runs: true, owner: { ...OMAR, id: "u-omar" } });
    expect(output(html)).toContain(">safe_schools<");
    expect(html).not.toContain("omar.");
    expect(html).not.toContain("Belongs to");
    expect(html).not.toContain("own copy");
  });
});
