import { describe, expect, it } from "vitest";
import { NOT_TAKEN, runEnd, runEndWords, type RunEnd, type RunTrouble } from "./run-end";

const MADE = "stations_buffer";
const said = (end: RunEnd, kept = true) => {
  const { text, table, after, detail } = runEndWords(end, "Buffer", kept);
  return { sentence: `${text}${table ?? ""}${after}`, detail };
};
const trouble = (part: RunTrouble["part"], code: string | null, words: string | null = null): RunTrouble => ({ part, code, words });

const KEPT = "Buffer didn’t finish. Your settings are kept, so you can run it again.";
const LOST = "The connection was lost. Buffer may still finish. Look in Data before you run it again.";
const OPEN = "Buffer may still finish. Look in Data before you run it again.";
const NOT_ADDED = "Buffer made the dataset stations_buffer, but it could not be added to this map. You find it in Data.";
const UNKNOWN = "Buffer made the dataset stations_buffer. It is not known whether it is on this map. Reload the page to see.";
const BROKE = "An unexpected server error occurred.";

describe("what is said of a run that did not end as it should", () => {
  it.each<[string, RunTrouble, string | null, string, string | null]>([
    ["a wrong value, before it ran", trouble("prepare", "invalid_request", "“distance” must be a positive number of metres on the ground."), null, "“distance” must be a positive number of metres on the ground.", null],
    ["a taken name, as it started", trouble("start", "name_taken", "A table named “a” already exists."), null, "A table named “a” already exists.", null],
    ["a limit that ended it", trouble("run", "operation_timeout", "The operation exceeded the 600s execution budget."), null, "The operation exceeded the 600s execution budget.", null],
    ["somebody cancelled it", trouble("run", "cancelled", "The run was cancelled."), null, "The run was cancelled.", null],
    ["no answer before it ran", trouble("prepare", null, "The server did not answer."), null, KEPT, "The server did not answer."],
    ["a server that broke before it ran", trouble("prepare", "internal", BROKE), null, KEPT, BROKE],
    ["a server that broke as it started", trouble("start", "internal", BROKE), null, KEPT, BROKE],
    ["a proxy that turned the start away", trouble("start", NOT_TAKEN, "The server is busy. Try again in a moment."), null, KEPT, "The server is busy. Try again in a moment."],
    ["a run that broke", trouble("run", "internal", BROKE), null, KEPT, BROKE],
    ["the answer to the start was lost", trouble("start", null, "The server did not answer."), null, LOST, null],
    ["the answers stopped while it ran", trouble("follow", null, "The server did not answer."), null, LOST, null],
    ["a proxy that answers for the server while it runs", trouble("follow", NOT_TAKEN, "The server is busy. Try again in a moment."), null, LOST, null],
    ["asking is refused while it runs", trouble("follow", "authentication_required", "Sign in to continue."), null, OPEN, "Sign in to continue."],
    ["the layer is refused", trouble("layer", "stale_revision", "This item has changed."), MADE, NOT_ADDED, "This item has changed."],
    ["the server breaks over the layer", trouble("layer", "internal", BROKE), MADE, NOT_ADDED, BROKE],
    ["a proxy that turned the layer away", trouble("layer", NOT_TAKEN, "The server is busy. Try again in a moment."), MADE, NOT_ADDED, "The server is busy. Try again in a moment."],
    ["the answer about the layer is lost", trouble("layer", null, "The server did not answer."), MADE, UNKNOWN, null],
    ["the answer about the dataset is lost", trouble("read", null, "The server did not answer."), MADE, UNKNOWN, null],
    ["the dataset cannot be read", trouble("read", "internal", BROKE), MADE, UNKNOWN, null],
  ])("%s", (_name, what, made, sentence, detail) => {
    expect(said(runEnd(what, made))).toEqual({ sentence, detail });
  });

  it("never says that nothing was made, or gives a reason instead, once the dataset is there", () => {
    for (const part of ["prepare", "start", "run", "follow", "read", "layer"] as const) {
      for (const code of [null, NOT_TAKEN, "internal", "name_taken", "invalid_request"]) {
        expect(["not_added", "unknown"]).toContain(runEnd({ part, code, words: "Words." }, MADE).kind);
      }
    }
  });

  it("speaks of kept settings only in the form that has them", () => {
    const end = runEnd(trouble("run", "internal", BROKE), null);
    expect(said(end, false)).toEqual({ sentence: "Buffer didn’t finish.", detail: BROKE });
  });
});
