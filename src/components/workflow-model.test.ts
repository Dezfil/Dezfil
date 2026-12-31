import { describe, it, expect } from "vitest";
import type { RecipeSummary } from "@/lib/operations/recipe-summary";
import type { Place } from "./projects/access-model";
import { chipFor, deleteWords, matchesQuery, nodeState, passesFilter, sortWorkflows, type WorkflowListing, type WorkflowStep } from "./workflow-model";

const sum = (status: RecipeSummary["status"], count = 0): RecipeSummary => ({
  nodes: 3, sources: 1, liveOutputs: 0, status, count,
});
const wf = (name: string, status: RecipeSummary["status"], count = 0, when = "2026-08-25T00:00:00.000Z"): WorkflowListing => ({
  id: name, name, origin: "workflow", projectId: null, createdAt: when, updatedAt: when, lastChangedAt: when, summary: sum(status, count), steps: [],
});

describe("the chip a card wears", () => {
  it("words each status the way the spec does", () => {
    expect(chipFor(sum("empty"))).toEqual({ label: "Empty", tone: "muted" });
    expect(chipFor(sum("cannot_run", 2))).toEqual({ label: "2 cannot run", tone: "bad" });
    expect(chipFor(sum("in_progress", 1))).toEqual({ label: "1 in progress", tone: "accent" });
    expect(chipFor(sum("failed", 1))).toEqual({ label: "1 failed", tone: "bad" });
    expect(chipFor(sum("run_again", 3))).toEqual({ label: "3 to run again", tone: "warn" });
    expect(chipFor(sum("never_run", 3))).toEqual({ label: "Never run", tone: "muted" });
    expect(chipFor(sum("partly_never_run", 1))).toEqual({ label: "1 never run", tone: "muted" });
    expect(chipFor(sum("up_to_date"))).toEqual({ label: "Up to date", tone: "muted", tick: true });
  });
});

describe("the filters", () => {
  const cannot = wf("a", "cannot_run", 1), failed = wf("b", "failed", 1), again = wf("c", "run_again", 2);
  const never = wf("d", "never_run", 3), partly = wf("e", "partly_never_run", 1), fine = wf("f", "up_to_date"), empty = wf("g", "empty");
  const all = [cannot, failed, again, never, partly, fine, empty];
  it("Needs attention keeps cannot-run, failed and to-run-again, nothing else", () => {
    expect(all.filter((w) => passesFilter(w, "attention")).map((w) => w.id)).toEqual(["a", "b", "c"]);
  });
  it("Never run keeps only workflows with nodes and no output at all", () => {
    expect(all.filter((w) => passesFilter(w, "never")).map((w) => w.id)).toEqual(["d"]);
  });
  it("All keeps everything, and search matches the name", () => {
    expect(all.filter((w) => passesFilter(w, "all")).length).toBe(7);
    expect(all.filter((w) => matchesQuery(w, "  A ")).map((w) => w.id)).toEqual(["a"]);
    expect(all.filter((w) => matchesQuery(w, "")).length).toBe(7);
  });
});

describe("the sorts", () => {
  it("sort by last edited, by created, and by name", () => {
    const a = { ...wf("b", "up_to_date"), createdAt: "2026-08-01T00:00:00.000Z", lastChangedAt: "2026-08-25T10:00:00.000Z" };
    const b = { ...wf("a", "up_to_date"), createdAt: "2026-08-02T00:00:00.000Z", lastChangedAt: "2026-08-25T09:00:00.000Z" };
    expect(sortWorkflows([b, a], "edited").map((w) => w.name)).toEqual(["b", "a"]);
    expect(sortWorkflows([a, b], "created").map((w) => w.name)).toEqual(["a", "b"]);
    expect(sortWorkflows([a, b], "name").map((w) => w.name)).toEqual(["a", "b"]);
  });
});

describe("the question before a workflow is deleted", () => {
  it("says how many datasets stay, one of them in the singular, and nothing where there are none", () => {
    expect([0, 1, 2, 12].map((n) => deleteWords(n).question)).toEqual([
      "Delete?", "Delete? 1 dataset stays", "Delete? 2 datasets stay", "Delete? 12 datasets stay",
    ]);
  });
  it("says the same in its hint", () => {
    expect([0, 1, 2].map((n) => deleteWords(n).hint)).toEqual([
      "Click again to delete. It has no datasets that would stay.",
      "Click again to delete. Its 1 dataset stays in Data.",
      "Click again to delete. Its 2 datasets stay in Data.",
    ]);
  });
});

describe("what deleting a shared workflow asks", () => {
  const person = (name: string, over: object = {}) => ({ name, sqlName: name.toLowerCase(), role: "viewer", deactivated: false, ...over }) as never;
  const own = (...people: never[]): Place => ({ kind: "own", id: "s", name: "Survey", people: { status: "ready", people: [person("Lena Vogt", { role: "owner" }), ...people] } });
  const JONAS = person("Jonas Weber"), MARA = person("Mara Lindt"), KIM = person("Kim Falk", { deactivated: true });

  it.each<[string, Place, string, string]>([
    ["one other person", own(JONAS, KIM), "Delete? 1 person loses it too", "Jonas loses it too."],
    ["two", own(JONAS, MARA), "Delete? 2 people lose it too", "Jonas and Mara lose it too."],
    ["people who cannot be read", { kind: "own", id: "s", name: "Survey", people: { status: "failed" } }, "Delete? Others may lose it too", "Everyone in Survey loses it too."],
    ["somebody else's project", { kind: "theirs", id: "h", name: "Harbor", owner: null }, "Delete? Others lose it too", "Everyone in Harbor loses it too."],
    ["a project one is not in", { kind: "not-in", id: "x" }, "Delete? Others lose it too", "The people of a project you’re not in lose it too."],
  ])("says who loses it: %s", (_who, place, question, line) => {
    expect(deleteWords(2, place)).toEqual({ question, loses: line, hint: `Click again to delete. ${line} Its 2 datasets stay in Data.` });
    expect(deleteWords(0, place).hint).toBe(`Click again to delete. ${line} It has no datasets that would stay.`);
  });

  it("asks as for one in no project where nobody else can open it", () => {
    for (const place of [null, own(), own(KIM)]) expect(deleteWords(1, place)).toEqual({ question: "Delete? 1 dataset stays", loses: null, hint: "Click again to delete. Its 1 dataset stays in Data." });
  });
});

describe("a node's state word on the workflow page", () => {
  const node = (o: Partial<WorkflowStep>): WorkflowStep => ({
    id: "n", ordinal: 0, operation: "buffer", parameters: {}, proposedParameters: null, output: null, reads: [],
    condition: "current", conditions: ["current"], causes: [], missingInputs: [], inputs: [], latestAttempt: null,
    lastSuccessAt: null, ...o,
  });
  it("says the un-runnable before the un-current, and a run in flight first", () => {
    expect(nodeState(node({ latestAttempt: { state: "running" } })).label).toBe("running");
    expect(nodeState(node({ conditions: ["broken", "stale"], latestAttempt: { state: "failed" } })).label).toBe("cannot run");
    expect(nodeState(node({ conditions: ["stale"], latestAttempt: { state: "failed" } })).label).toBe("run failed");
    expect(nodeState(node({ conditions: ["output_missing", "stale"] })).label).toBe("output deleted");
    // An output that exists outside the reader's reach is not deleted.
    expect(nodeState(node({ conditions: ["output_unavailable"] }))).toEqual({ label: "output not available", tone: "muted" });
    expect(nodeState(node({ conditions: ["stale"], proposedParameters: { a: 1 } })).label).toBe("stale");
    expect(nodeState(node({ conditions: ["current"], proposedParameters: { a: 1 } })).label).toBe("edited");
    expect(nodeState(node({ conditions: ["never_run"] })).label).toBe("never run");
    expect(nodeState(node({ conditions: ["current"], latestAttempt: { state: "cancelled" } })).label).toBe("up to date");
  });
});
