import { afterEach, expect, it, vi } from "vitest";
import type { WorkflowListing, WorkflowStep } from "../workflow-model";
import { additionRecovery } from "./addition-recovery";
import { buffer, stepOf } from "./canvas-fixtures";
import { storedEdit, storedLayout, storedName } from "./lost-save";
import type { LayoutRead } from "./placement";
import { WorkflowDocument } from "./workflow-document";

/**
 * A save arrives, its answer does not, and a run of a changed step ends
 * before the page reads what the server holds. The changed step's settings
 * count now and its table is new: that is the run's doing, and the save is
 * found. Beside a change by somebody else it is not, run or no run.
 */

afterEach(() => vi.unstubAllGlobals());

const output = { id: "t2", name: "near" };
const near = { ...stepOf(buffer("near", "stations"), 0), parameters: { input: "stations", distance: 1, name: "near" },
  proposedParameters: { input: "stations", distance: 2, name: "near" }, origin: null, output: { id: "t1", name: "near" },
  lastSuccessAt: "2026-01-01T00:00:00.000Z", condition: "current", conditions: ["current"], otherOutputs: [], templateResult: { template: "racks", version: 1 } } as WorkflowStep;
const far = { ...stepOf(buffer("far", "cafes"), 1), parameters: { input: "cafes", distance: 9, name: "far" }, otherOutputs: [] } as WorkflowStep;
const before = { id: "w", name: "Before", editRevision: "seen", steps: [near, far] } as unknown as WorkflowListing;
const layout: LayoutRead = { steps: { near: { x: 0, y: 0 }, far: { x: 240, y: 0 } }, sources: {}, notes: [], updatedAt: null, editRevision: "seen" };

/** The read never told that the waiting settings came from a layer. */
const ran = (step: WorkflowStep): WorkflowStep => ({ ...step, output, lastSuccessAt: "2026-01-02T00:00:00.000Z", templateResult: null,
  ...(step.proposedParameters ? { parameters: step.proposedParameters, proposedParameters: null, origin: { captured: "a layer" } } : {}),
  otherOutputs: [{ id: "t9", name: "near", runner: { name: "Bea", sqlName: "bea" } }] } as WorkflowStep);

type Held = { recipe: WorkflowListing; layout: LayoutRead };
const added = { operation: "buffer", parameters: { input: "stations", distance: 5, name: "third" } };
const moved = { ...layout, steps: { ...layout.steps, near: { x: 96, y: 48 } } };
/** Each save: what the server holds once it arrived, and how the page finds it. */
const saves: Record<string, { stored: Held; find: (document: WorkflowDocument) => Promise<unknown> }> = {
  layout: { stored: { recipe: before, layout: moved }, find: (document) => storedLayout(document, moved) },
  name: { stored: { recipe: { ...before, name: "After" }, layout }, find: (document) => storedName(document, "After") },
  "changed settings": {
    stored: { recipe: { ...before, steps: [near, { ...far, parameters: { ...far.parameters, distance: 10 } }] }, layout },
    find: (document) => storedEdit(document, "far", { ...far.parameters, distance: 10 }),
  },
  "added step": {
    stored: { recipe: { ...before, steps: [near, far, { ...stepOf({ id: "third", ...added }, 2), otherOutputs: [] } as WorkflowStep] }, layout },
    find: (document) => additionRecovery(document, added)(),
  },
};
function open({ stored }: { stored: Held }, change: (held: Held) => Held) {
  const document = new WorkflowDocument("w");
  document.install(before, layout);
  const held = change(stored);
  const at = { recipe: { ...held.recipe, editRevision: "saved" }, layout: { ...held.layout, editRevision: "saved" } };
  vi.stubGlobal("fetch", vi.fn(async (path: string) => Response.json(path.endsWith("/layout") ? { layout: at.layout } : { recipe: at.recipe })));
  return document;
}
const runOf = (...ids: string[]) => ({ recipe, layout }: Held): Held =>
  ({ recipe: { ...recipe, steps: recipe.steps.map((step) => (ids.includes(step.id) ? ran(step) : step)) }, layout });

it.each(Object.keys(saves))("finds a saved %s although a run of a changed step ended in between", async (kind) => {
  const document = open(saves[kind], runOf("near"));
  expect(await saves[kind].find(document)).not.toBeNull();
});

it.each(Object.keys(saves))("finds a saved %s although a run of every step ended in between", async (kind) => {
  const document = open(saves[kind], runOf("near", "far", "third"));
  expect(await saves[kind].find(document)).not.toBeNull();
});

const theirs: Record<string, (held: Held) => Held> = {
  "a change to the step that ran": ({ recipe, layout }) => ({ layout, recipe: { ...recipe, steps: recipe.steps.map((step) => (step.id === "near" ? { ...step, proposedParameters: { ...step.parameters, distance: 7 } } : step)) } }),
  "other settings that were run": ({ recipe, layout }) => ({ layout, recipe: { ...recipe, steps: recipe.steps.map((step) => (step.id === "near" ? { ...step, parameters: { ...step.parameters, distance: 7 } } : step)) } }),
  "a removed step": ({ recipe, layout }) => ({ layout, recipe: { ...recipe, steps: recipe.steps.filter((step) => step.id !== "near") } }),
  "a note": ({ recipe, layout }) => ({ recipe, layout: { ...layout, notes: [{ id: "n", x: 0, y: 0, w: 240, h: 160, color: "yellow", text: "theirs" }] } }),
};
it.each(Object.keys(saves).flatMap((kind) => Object.keys(theirs).map((change) => [kind, change] as const)))(
  "takes a %s with %s beside the run for somebody else's edit", async (kind, change) => {
    const document = open(saves[kind], (held) => theirs[change](runOf("near")(held)));
    expect(await saves[kind].find(document)).toBeNull();
  });
