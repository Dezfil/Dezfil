import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EDIT_REVISION_HEADER } from "@/lib/edit-basis";
import type { WorkflowListing, WorkflowStep } from "../workflow-model";
import { EMPTY_HISTORY, type History, type RecipeStep } from "./canvas-history";
import { noticeTime } from "./CanvasNotices";
import { wire, type Wire } from "./fetch-wire";
import { readRecipe, runInverse, type OperationScreen } from "./history-operation";
import type { LayoutRead } from "./placement";
import type { SaveState } from "./use-layout-saves";
import { RecipeEditor } from "./use-recipe-edits";
import { WorkflowDocument } from "./workflow-document";

/**
 * Undo of a removed step asks the server for the step by the identity it
 * had. The server's record of the removal says what comes back; the page
 * neither claims a result nor adds the step from what it remembers, unless
 * the server has no record of it any more.
 */
const W = "w4", RESTORE = `/api/recipes/${W}/steps/old/restore`, ADD = `/api/recipes/${W}/steps`;
const T = "2026-01-02T00:00:00.000Z";
const step = (id: string, ordinal: number, name: string, extra: object = {}): WorkflowStep => ({
  id, recipeId: W, ordinal, operation: "buffer", parameters: { input: "points", name }, proposedParameters: null, output: null, origin: null,
  condition: "ready", conditions: ["ready"], causes: [], missingInputs: [], inputs: [], reads: ["points"], latestAttempt: null, lastSuccessAt: null, ...extra,
} as unknown as WorkflowStep);
const OTHER = step("other", 0, "other"), READER = step("reader", 1, "reader", { reads: ["old"] });
const recipe = (editRevision: string, steps: WorkflowStep[]) => ({ id: W, name: "Workflow", editRevision, projectId: null, steps } as unknown as WorkflowListing);
const layout: LayoutRead = { steps: { other: { x: 48, y: 40 } }, sources: {}, notes: [], updatedAt: null, editRevision: "removed" };
const restored = (more: object = {}) => ({ removed: "old", name: "old", renamedFrom: null, output: "back", readers: [], message: "The step is back.", ...more });

// It had run: its table is still there, and holds its name.
const removed = (nodeId: string, ran: string | null): RecipeStep => ({
  kind: "recipe", nodeId, watermarks: { [nodeId]: ran }, label: "Buffer removed",
  op: { kind: "remove", operation: "buffer", parameters: { input: "points", name: nodeId }, position: { x: 48, y: 120 }, ordinal: 1, dataset: "exists" },
});

let w: Wire, history: History, said: string[], whispers: SaveState[], placed: unknown[], tablesRead: number, editor: RecipeEditor, removal: RecipeStep;
beforeEach(() => {
  w = wire(); vi.stubGlobal("fetch", w.fetch);
  said = []; whispers = []; placed = []; tablesRead = 0;
  const document = new WorkflowDocument(W);
  document.install(recipe("removed", [OTHER, READER]), layout);
  editor = new RecipeEditor(W, { onState: (s) => whispers.push(s), onAccepted: () => undefined, onBroughtBack: () => { tablesRead += 1; } }, { lockReason: () => null, say: () => undefined }, document);
  removal = removed("old", T);
  history = { ...EMPTY_HISTORY, past: [removal] };
});
afterEach(() => vi.unstubAllGlobals());

const screen: OperationScreen = {
  lockReason: null, say: (text) => said.push(text), failed: (message, retry) => whispers.push({ kind: "failed", message, retry }),
  recovered: () => whispers.push({ kind: "saved" }), runWord: () => null, stored: () => ({ other: { x: 48, y: 40 } }),
  dropNode: () => undefined, placeNode: (id, position) => placed.push({ id, position }), freeName: (name) => `${name}_2`,
};
const press = async (record: RecipeStep, direction: "undo" | "redo", steps: WorkflowStep[]) => {
  void runInverse(record, direction, {
    edits: editor, screen: () => screen, read: () => readRecipe(W), record: () => history, put: (next) => { history = next; },
    labelOf: (id) => id, answered: () => undefined, forget: () => undefined, enqueue: (job) => void job(),
  });
  await w.settle();
  w.pending("GET", `/api/recipes/${W}`)[0].ok({ recipe: recipe("removed", steps) });
  await w.settle();
};

it("brings the step back by the record of its removal, at its place, and Redo removes it again", async () => {
  await press(removal, "undo", [OTHER, READER]);
  expect(w.pending("POST", ADD)).toEqual([]);
  const [asked] = w.pending("POST", RESTORE);
  expect(asked.body).toBeNull();
  expect(asked.headers.get(EDIT_REVISION_HEADER)).toBe("removed");
  const back = step("fresh", 1, "old", { output: { id: "t1", name: "old" }, lastSuccessAt: T });
  asked.ok({ editRevision: "back", step: back, restored: restored() });
  await w.settle();
  expect(said).toEqual(["Undone: Buffer removed"]);
  expect(placed).toEqual([{ id: "fresh", position: { x: 48, y: 120 } }]);
  // Its table can have been deleted meanwhile, which only a new list tells.
  expect(tablesRead).toBe(1);
  expect(w.calls.filter((call) => !call.answered)).toEqual([]);
  // The step it is now is the one Redo takes away; the run it had is no newer.
  const redo = history.future[0] as RecipeStep;
  expect(redo).toMatchObject({ nodeId: "fresh", watermarks: { fresh: T } });
  await press(redo, "redo", [OTHER, back, { ...READER, ordinal: 2 }]);
  w.pending("DELETE", `${ADD}/fresh`)[0].ok({ editRevision: "again", removed: "fresh", output: null, readers: [], outputsRemain: true, message: "" });
  await w.settle();
  expect(said.at(-1)).toBe("Redone: Buffer removed");
  expect(history.past).toHaveLength(1);
});

it("says what the server says when the step could not have its name or its result back", async () => {
  await press(removal, "undo", [OTHER, READER]);
  const message = 'The step is back as "old_2", because "old" is no longer available in this workflow. It has not run yet.';
  w.pending("POST", RESTORE)[0].ok({ editRevision: "back", step: step("fresh", 1, "old_2"), restored: restored({ name: "old_2", renamedFrom: "old", output: "lost", message }) });
  await w.settle();
  expect(said).toEqual([`Undone: Buffer removed. ${message}`]);
});

it("asks for the same step again when the answer was lost, on the version it was asked with", async () => {
  await press(removal, "undo", [OTHER, READER]);
  w.pending("POST", RESTORE)[0].cut();
  await w.settle();
  expect(said.at(-1)).toMatch(/^Not undone: /);
  expect(history.past).toEqual([removal]);
  const failed = whispers.at(-1);
  if (failed?.kind !== "failed") throw new Error("No Retry was offered");
  failed.retry();
  await w.settle();
  // It landed the first time, under a name of its own: only the server knows.
  w.pending("GET", `/api/recipes/${W}`)[0].ok({ recipe: recipe("back", [OTHER, step("fresh", 1, "old_2"), READER]) });
  await w.settle();
  expect(w.pending("POST", ADD)).toEqual([]);
  const [again] = w.pending("POST", RESTORE);
  expect(again.headers.get(EDIT_REVISION_HEADER)).toBe("removed");
  again.ok({ editRevision: "back", step: step("fresh", 1, "old_2"), restored: restored({ name: "old_2", renamedFrom: "old", output: "lost" }) });
  await w.settle();
  expect(history.future).toMatchObject([{ nodeId: "fresh" }]);
  expect(whispers.at(-1)).toEqual({ kind: "saved" });
});

const OLDER = removed("older", null);
const twoRemovals = () => { history = { ...EMPTY_HISTORY, past: [OLDER, removal] }; };

it("lets go of a step the server will not bring back, so that the next press reaches the one before it", async () => {
  twoRemovals();
  await press(removal, "undo", [OTHER, READER]);
  w.pending("POST", RESTORE)[0].refuse(400, "invalid_request", "The step cannot come back.");
  await w.settle();
  expect(said).toEqual(["Not undone: The step cannot come back."]);
  expect(history.past).toEqual([OLDER]);
  await press(OLDER, "undo", [OTHER, READER]);
  expect(w.pending("POST", `${ADD}/older/restore`)).toHaveLength(1);
});

it("lets go also of a step it could neither have back nor add", async () => {
  twoRemovals();
  await press(removal, "undo", [OTHER, READER]);
  w.pending("POST", RESTORE)[0].refuse(404, "removed_step_gone", "The workflow has no record of that step any more.");
  await w.settle();
  w.pending("POST", ADD)[0].refuse(400, "sql_error", 'There is no dataset "points" you can read here.');
  await w.settle();
  expect(said).toEqual(['Not undone: There is no dataset "points" you can read here.']);
  expect(history.past).toEqual([OLDER]);
});

it.each([["storage_full", 409], ["run_in_flight", 409]])("keeps the step for the next press when %s refuses it, which passes", async (code, status) => {
  twoRemovals();
  await press(removal, "undo", [OTHER, READER]);
  w.pending("POST", RESTORE)[0].refuse(status, code, "Not now.");
  await w.settle();
  expect(said).toEqual(["Not undone: Not now."]);
  expect(history.past).toEqual([OLDER, removal]);
});

it.each([["query_timeout", 422], ["query_memory_exceeded", 400]])("keeps a step it could not add because of %s, and adds it at the next press", async (code, status) => {
  twoRemovals();
  const pressed = async () => {
    await press(removal, "undo", [OTHER, READER]);
    w.pending("POST", RESTORE)[0].refuse(404, "removed_step_gone", "There is no record of that step.");
    await w.settle();
    return w.pending("POST", ADD)[0];
  };
  (await pressed()).refuse(status, code, "The server has too much to do.");
  await w.settle();
  expect(said).toEqual(["Not undone: The server has too much to do."]);
  expect(history.past).toEqual([OLDER, removal]);
  (await pressed()).ok({ editRevision: "added", step: step("fresh", 2, "old") });
  await w.settle();
  w.pending("POST", `${ADD}/fresh/move`)[0].ok({ editRevision: "moved" });
  await w.settle();
  expect(said.at(-1)).toMatch(/^Undone: Buffer removed/);
  expect(history.past).toEqual([OLDER]);
});

it("adds the step from what the page knows, as never run and under a free name, when the server has no record of it", async () => {
  await press(removal, "undo", [OTHER, READER]);
  w.pending("POST", RESTORE)[0].refuse(404, "removed_step_gone", "The workflow has no record of that step any more.");
  await w.settle();
  const [first] = w.pending("POST", ADD);
  expect(first.body).toEqual({ operation: "buffer", parameters: { input: "points", name: "old" } });
  first.refuse(400, "name_taken", 'A table named "old" already exists.');
  await w.settle();
  const [second] = w.pending("POST", ADD);
  expect(second.body).toEqual({ operation: "buffer", parameters: { input: "points", name: "old_2" } });
  second.ok({ editRevision: "added", step: step("fresh", 2, "old_2") });
  await w.settle();
  w.pending("POST", `${ADD}/fresh/move`)[0].ok({ editRevision: "moved" });
  await w.settle();
  expect(said).toEqual(['Undone: Buffer removed. The step is back as "old_2", because "old" is taken. It has not run yet. Still reading "old": reader.']);
  expect(history.future).toMatchObject([{ nodeId: "fresh" }]);
});

it("leaves a notice standing for as long as it takes to read", () => {
  expect(noticeTime("Undone: Buffer removed")).toBe(3200);
  expect(noticeTime("Locked.", "bad")).toBe(5200);
  expect(noticeTime("x".repeat(200))).toBe(12_000);
});
