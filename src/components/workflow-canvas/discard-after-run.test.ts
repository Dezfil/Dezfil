import { afterEach, expect, it, vi } from "vitest";
import type { WorkflowListing } from "../workflow-model";
import { EMPTY_HISTORY, type History } from "./canvas-history";
import { buffer, stepOf } from "./canvas-fixtures";
import { wire } from "./fetch-wire";
import { makeRecording } from "./history-recording";
import { RecipeEditor } from "./use-recipe-edits";
import type { SaveState } from "./use-layout-saves";
import { WorkflowDocument } from "./workflow-document";

/** Discard edit pressed in the moment a run of the step ends: the change
 * counts now, so nothing is discarded, and the page says so and reads what
 * stands. A run asked for next is not held back by it. */

afterEach(() => vi.unstubAllGlobals());

it("says that the change counts already, reads the workflow again and holds nothing back", async () => {
  const w = wire(); vi.stubGlobal("fetch", w.fetch);
  const document = new WorkflowDocument("w");
  const step = { ...stepOf(buffer("near", "stations"), 0), proposedParameters: { distance: 5 } };
  document.install({ id: "w", editRevision: "seen", steps: [step] } as unknown as WorkflowListing,
    { steps: {}, sources: {}, notes: [], updatedAt: null, editRevision: "seen" });
  const states: SaveState[] = [], said: string[] = [];
  let reads = 0, record: History = EMPTY_HISTORY;
  const retry = { lockReason: () => null, say: (text: string) => { said.push(text); } };
  const editor = new RecipeEditor("w", { onState: (state) => { states.push(state); }, onAccepted: () => { reads += 1; } }, retry, document);
  const layer = makeRecording();
  layer.setPorts({
    edits: editor, record: () => record, put: (next) => { record = next; },
    known: () => ({ parameters: step.parameters, proposedParameters: step.proposedParameters }),
    labelOf: () => "Buffer", operationLabel: () => "Buffer", editLabel: () => "Buffer edited",
    answered: () => undefined, forget: () => undefined, watermarksFor: () => ({}),
    removalFacts: () => ({ operation: "buffer", ordinal: 0, position: null }), retry,
  });
  const discarded = layer.edits.discard("near");
  const barrier = editor.settled();
  await w.settle();
  const message = "No change is waiting for a run on this step.";
  w.pending("DELETE", "/api/recipes/w/steps/near/proposal")[0].refuse(409, "no_pending_edit", message);
  expect(await discarded).toMatchObject({ kind: "refused", code: "no_pending_edit" });
  expect(await barrier).toBeNull();
  expect(said).toEqual([message]);
  expect(reads).toBe(1);
  expect(states.at(-1)).toEqual({ kind: "saved" });
  expect(document.stale).toBe(false);
  expect(record.past).toEqual([]);
});
