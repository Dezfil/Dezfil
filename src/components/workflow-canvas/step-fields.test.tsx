import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { TableListing } from "../api";
import type { WorkflowStep } from "../workflow-model";
import { canvasGraph, type NodeMember } from "./graph";
import { NodePanel } from "./NodePanel";

/** What stands under an input, a setting and the dataset's name of a
 * workflow step when one of them is refused. */

const draft = vi.hoisted(() => ({ values: {} as Record<string, unknown>, refusals: {} as Record<string, string>, set: vi.fn() }));
vi.mock("./use-panel-draft", () => ({
  usePanelDraft: () => ({ values: draft.values, refusals: draft.refusals, set: draft.set, discard: vi.fn(), sent: draft.values, setInvalid: vi.fn() }),
}));
vi.mock("../builder/drawer/use-dry-run", async (original) => ({
  ...(await original<typeof import("../builder/drawer/use-dry-run")>()),
  useDryRun: () => ({ state: "checking" }),
}));
vi.mock("./RunSection", () => ({ RunSection: () => null }));

const table = (name: string): TableListing =>
  ({ id: `t_${name}`, name, qualifiedName: name, rowCount: 3, geometryColumn: "geom", geometryType: "POINT", importedAt: "2026-10-01T10:00:00Z" }) as unknown as TableListing;

const OUTPUT_NAME = '[id="output-name"]';
let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); draft.refusals = {}; draft.set.mockClear(); });
afterEach(() => form.unmount());

async function open(values: Record<string, unknown>, refusals: Record<string, string> = {}, saved = values) {
  draft.values = values;
  draft.refusals = refusals;
  const tables = [table("stops"), table("near")];
  const step: WorkflowStep = {
    id: "s", operation: "buffer", parameters: saved, ordinal: 0, proposedParameters: null, output: null, reads: [], condition: "never_run",
    conditions: ["never_run"], causes: [], missingInputs: [], inputs: [], latestAttempt: null, lastSuccessAt: null,
  };
  const graph = canvasGraph({ steps: [step], layout: { steps: {}, sources: {} }, tables, operations: OPERATIONS });
  const member = graph.members.find((m) => m.id === "s") as NodeMember;
  await form.render(<NodePanel recipeId="w" member={member} graph={graph} operations={OPERATIONS} tables={tables} onClose={() => {}} onRemove={() => {}} />);
}
const spoken = () => form.all('[aria-live="polite"]').map((element) => element.textContent).filter(Boolean);

describe("a workflow step's fields", () => {
  it("are named in sentence case, one label each", async () => {
    await open({ input: "stops", distance: 500, name: "ring" });
    expect(form.all("label").map((label) => label.textContent)).toEqual(["Features to buffer", "Distance (m)", "Table name"]);
  });

  it("say a taken name under the name, politely", async () => {
    await open({ input: "stops", distance: 500, name: "near" });
    expect(form.wrong(form.one(OUTPUT_NAME))).toContain("“near” already exists");
    expect(spoken()).toHaveLength(1);
    expect(form.all('[role="alert"]')).toHaveLength(0);
    await open({ input: "stops", distance: 500, name: "ring" });
    expect(form.wrong(form.one(OUTPUT_NAME))).toBeNull();
  });

  it("say what the server refused under the input, the setting and the name it is about", async () => {
    await open({ input: "stops", distance: 500, name: "ring" }, {
      input: "There is no dataset named stops.", distance: "That distance is too far here.", name: "That name is reserved.",
    });
    expect(form.wrong(form.one('[data-input="input"]'))).toBe("There is no dataset named stops.");
    expect(form.wrong(form.one('[data-param="distance"]'))).toBe("That distance is too far here.");
    expect(form.wrong(form.one(OUTPUT_NAME))).toBe("That name is reserved.");
    expect(spoken()).toEqual(["There is no dataset named stops.", "That distance is too far here.", "That name is reserved."]);
  });

  it("say why the input it reads is not accepted in the same place, before what the server says", async () => {
    await open({ input: "gone", distance: 500, name: "ring" }, { input: "The server says no." });
    const picker = form.one('[data-input="input"]');
    expect(form.wrong(picker)).toBe("Not accepted: “gone” is not on the canvas or in the workspace.");
    expect(form.main.textContent).not.toContain("The server says no.");
    expect(spoken()).toEqual(["Not accepted: “gone” is not on the canvas or in the workspace."]);
    await open({ input: "stops", distance: 500, name: "ring" });
    expect(form.wrong(form.one('[data-input="input"]'))).toBeNull();
  });

  it.each([
    ["number", '[data-param="distance"]', "distance", [500, 900, 1200]],
    ["name", OUTPUT_NAME, "name", ["ring", "rings", "ringsx"]],
  ])("go back on Escape to the %s that was saved last, not to the one from before that", async (_what, at, key, [first, second, third]) => {
    const base = { input: "stops", distance: 500, name: "ring" };
    await open({ ...base, [key]: first });
    await form.typeIn(form.one(at), String(second));
    // What was typed is saved a moment later, with the focus where it is.
    await open({ ...base, [key]: second });
    await form.typeIn(form.one(at), String(third));
    await open({ ...base, [key]: third }, {}, { ...base, [key]: second });
    expect(await form.pressKey("Escape")).toBe(true);
    expect(draft.set.mock.calls.at(-1)!.slice(0, 2)).toEqual([key, second]);
    await open({ ...base, [key]: second });
    expect(await form.pressKey("Escape"), "nothing is typed any more").toBe(false);
  });

  it("do not ask for an input that is chosen and only has not run yet", async () => {
    draft.values = { input: "ring", name: "one_shape" };
    const steps = [["b", "buffer", { input: "stops", distance: 500, name: "ring" }], ["d", "dissolve", draft.values]].map(([id, operation, parameters], ordinal) => ({
      id, operation, parameters, ordinal, proposedParameters: null, output: null, reads: [], condition: "never_run",
      conditions: ["never_run"], causes: [], missingInputs: [], inputs: [], latestAttempt: null, lastSuccessAt: null,
    })) as unknown as WorkflowStep[];
    const tables = [table("stops")];
    const graph = canvasGraph({ steps, layout: { steps: {}, sources: {} }, tables, operations: OPERATIONS });
    const member = graph.members.find((m) => m.id === "d") as NodeMember;
    await form.render(<NodePanel recipeId="w" member={member} graph={graph} operations={OPERATIONS} tables={tables} onClose={() => {}} onRemove={() => {}} />);
    expect(form.main.textContent).toContain("Columns of ring come after its node runs.");
    expect(form.main.textContent).not.toContain("Choose an input first.");
  });

  it("say nothing about a name that is settled", async () => {
    await open({ input: "stops", distance: 500, name: "ring" });
    expect(form.all("[data-name-problem]")).toHaveLength(0);
    expect(form.all('[aria-invalid="true"]')).toHaveLength(0);
  });
});
