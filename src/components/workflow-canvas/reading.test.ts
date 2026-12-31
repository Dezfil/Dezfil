import { describe, expect, it } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { WorkflowStep } from "../workflow-model";
import { buffer, joinByKey, layoutOf, note, spatialJoin, sql, stepOf } from "./canvas-fixtures";
import { canvasGraph, type LayoutInput } from "./graph";
import { messageLines, runFacts, workflowReading } from "./reading";
import type { LayoutRead } from "./placement";
import type { RunMember, WorkflowRun } from "./run-overlay";
import type { TableListing } from "../api";

/**
 * A workflow as a list to read: its steps in the order a run takes them, each
 * with what it reads now, its sources in the order they are read, and what is
 * on the canvas for no step kept apart.
 */

const NOWHERE: LayoutRead = { steps: {}, sources: {}, notes: [], updatedAt: null };
const table = (name: string): TableListing => ({ id: name, name, rowCount: 12, geometryType: "POINT", geometryColumn: "geom" }) as unknown as TableListing;
const read = (steps: WorkflowStep[], layout: LayoutRead = NOWHERE, tables: string[] | null = null) =>
  workflowReading(canvasGraph({ steps, layout: layout as LayoutInput, tables: tables && tables.map(table), operations: OPERATIONS }), layout);
const names = (reading: ReturnType<typeof read>) => reading.steps.map((s) => s.member.id);

describe("the steps", () => {
  it("stand in the order a run takes them, whatever order they are handed over in", () => {
    const steps = [stepOf(joinByKey("rates", "collisions", "population"), 2), stepOf(sql("alone"), 1), stepOf(spatialJoin("collisions", "districts", "crashes"), 0)];
    const reading = read(steps);
    // One that reads nothing, and that nothing reads, has its turn as well.
    expect(names(reading)).toEqual(["collisions", "alone", "rates"]);
    expect(reading.steps.map((s) => s.at)).toEqual([1, 2, 3]);
  });

  it("say what each reads, a step's result by its name, and one table once", () => {
    const reading = read([stepOf(spatialJoin("collisions", "districts", "crashes"), 0), stepOf(joinByKey("twice", "collisions", "collisions"), 1)]);
    expect(reading.steps.map((s) => s.reads.map((r) => r.name))).toEqual([["districts", "crashes"], ["collisions"]]);
    expect(reading.steps[1].reads[0].ofStep).toBe(true);
  });

  it("say what an edited step reads now, and not what it was built from", () => {
    const edited = stepOf(buffer("near", "old_stops"), 0, {
      proposedParameters: { input: "new_stops", name: "near" }, reads: ["new_stops"],
      output: { id: "near", name: "near" }, inputs: [{ id: "o", name: "old_stops" }],
    });
    const reading = read([edited]);
    expect(reading.steps[0].reads.map((r) => r.name)).toEqual(["new_stops"]);
    expect(reading.sources.map((s) => s.name)).toEqual(["new_stops"]);
    expect(reading.loose).toEqual([]);
  });

  it("keep one that cannot run in its place, with the table it lost", () => {
    const lost = stepOf(buffer("near", "stops"), 0, { conditions: ["broken"], condition: "broken", missingInputs: [{ tableId: "x", tableName: "stops" }] });
    const reading = read([lost, stepOf(buffer("far", "near"), 1)]);
    expect(names(reading)).toEqual(["near", "far"]);
    expect(reading.steps[0].member.state.word).toBe("cannot run");
    expect(reading.steps[0].reads).toEqual([{ id: "src:stops", name: "stops", missing: true, ofStep: false }]);
  });
});

describe("the sources", () => {
  it("stand in the order the steps read them, each once", () => {
    const reading = read([stepOf(joinByKey("two", "zebras", "apples"), 0), stepOf(joinByKey("three", "two", "zebras"), 1), stepOf(buffer("four", "lakes"), 2)]);
    expect(reading.sources.map((s) => s.name)).toEqual(["zebras", "apples", "lakes"]);
  });

  it("without a step stand apart, and one that is gone says so", () => {
    const layout: LayoutRead = { ...NOWHERE, sources: { spare: { x: 0, y: 0 }, gone_spare: { x: 0, y: 200 } }, updatedAt: "2026-01-01T00:00:00.000Z" };
    const reading = read([stepOf(buffer("near", "stops"), 0)], layout, ["spare"]);
    expect(reading.sources.map((s) => [s.name, s.missing])).toEqual([["stops", true]]);
    expect(reading.loose.map((s) => [s.name, s.missing])).toEqual([["spare", false], ["gone_spare", true]]);
  });
});

describe("the notes", () => {
  const steps = [stepOf(buffer("one", "stops"), 0), stepOf(buffer("two", "one"), 1)];
  const at = { "src:stops": { x: 0, y: 400 }, one: { x: 400, y: 400 }, two: { x: 800, y: 400 } };
  const places = (notes: Parameters<typeof note>[0][]) => {
    const reading = read(steps, layoutOf(at, notes.map(note)));
    return { over: reading.steps.map((s) => s.over.map((n) => n.id)), under: reading.steps.map((s) => s.under.map((n) => n.id)), sources: reading.sourceNotes.map((n) => n.id), rest: reading.notes.map((n) => n.id) };
  };

  it("around several steps stand over the first of them", () => {
    expect(places([{ id: "section", x: 360, y: 340, w: 700, h: 300 }])).toEqual({ over: [["section"], []], under: [[], []], sources: [], rest: [] });
  });

  it("beside a step or a source stand with the nearest", () => {
    expect(places([{ id: "why", x: 800, y: 560 }, { id: "from", x: 0, y: 560, w: 200 }])).toEqual({ over: [[], []], under: [[], ["why"]], sources: ["from"], rest: [] });
  });

  it("in a workflow without steps stand by themselves, and an empty one nowhere", () => {
    const alone = read([], layoutOf({}, [note({ id: "a" }), note({ id: "b", text: "---\nlabel: note\n---\n" })]));
    expect(alone.notes.map((n) => n.id)).toEqual(["a"]);
  });
});

const member = (over: Partial<RunMember>): RunMember => ({ stepId: "one", ordinal: 0, operation: "buffer", name: "near_stops", state: "succeeded", jobId: null, stoppedBy: null, stoppedReason: null, output: null, attempt: null, ...over });
const run = (over: Partial<WorkflowRun>): WorkflowRun => ({
  id: "r", recipeId: "w", kind: "run_all", outcome: "completed", cancelled: false, startedAt: "2026-01-01T10:00:00.000Z", finishedAt: "2026-01-01T10:00:05.000Z",
  runner: { id: "a", name: "Jonas Weber", sqlName: "jonas_weber" } as unknown as WorkflowRun["runner"], members: [member({}), member({ stepId: "two", ordinal: 1, name: "far_stops" })], ...over,
});
const state = (over: object) => ({ runs: [], active: null, phase: "idle" as const, ended: null, ...over });

describe("how the last run went", () => {
  it.each([
    ["never run", state({}), { tone: "muted", words: "Never run · 2 steps" }],
    ["one step of it", state({ active: run({ outcome: null, finishedAt: null, members: [member({}), member({ stepId: "two", state: "running" })] }), phase: "running" }), { tone: "busy", words: "Running step 2 of 2" }],
    ["about to stop", state({ active: run({ outcome: null }), phase: "cancelling" }), { tone: "busy", words: "Cancelling…" }],
    ["done", state({ runs: [run({})] }), { tone: "ok", words: "Completed · 2 steps" }],
    ["partly done", state({ runs: [run({ outcome: "partly_completed", members: [member({}), member({ stepId: "two", state: "failed" })] })] }), { tone: "warn", words: "Partly completed · 1 of 2 succeeded" }],
    ["failed", state({ runs: [run({ outcome: "failed", members: [member({ state: "failed" })] })] }), { tone: "bad", words: "Failed" }],
  ])("is said for one that is %s", (_, now, said) => {
    expect(runFacts(now, 2)).toMatchObject(said);
  });

  it("names who ran it, and when", () => {
    expect(runFacts(state({ runs: [run({})] }), 2).last).toMatchObject({ runner: { name: "Jonas Weber" }, finishedAt: "2026-01-01T10:00:05.000Z" });
    expect(runFacts(state({}), 0).words).toBe("No steps yet");
  });
});

describe("the messages", () => {
  const labels = new Map([["one", "Buffer"]]);
  it("lead with the step's own name, and leave out what only started", () => {
    const failed = run({ outcome: "partly_completed", members: [
      member({ output: { id: "o", name: "near_stops" }, attempt: { state: "succeeded", error: null, acceptedAt: "", startedAt: "2026-01-01T10:00:01.000Z", finishedAt: "2026-01-01T10:00:02.000Z", output: null } }),
      member({ stepId: "gone", name: "far_stops", state: "failed", attempt: { state: "failed", error: { code: "x", message: "No such column." }, acceptedAt: "", startedAt: "2026-01-01T10:00:02.000Z", finishedAt: "2026-01-01T10:00:03.000Z", output: null } }),
    ] });
    const lines = messageLines([failed], (id) => labels.get(id) ?? null);
    expect(lines.map((l) => [l.lead, l.text, l.level])).toEqual([
      [null, "Partly completed · 1 of 2 succeeded", "warn"],
      // A step that is no longer there is named by what it wrote.
      ["far_stops", "failed. No such column.", "error"],
      ["Buffer", "wrote near_stops", "ok"],
    ]);
  });
});
