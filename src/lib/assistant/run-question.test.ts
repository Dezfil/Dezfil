import { describe, expect, it } from "vitest";
import { runQuestion, type PlannedStep } from "./run-question";

/**
 * What the question before a workflow's run says: the nodes that run, in their
 * order, those that run with a change, and those that do not run and why.
 */
const plan = (stepId: string, more: Partial<PlannedStep> = {}): PlannedStep => ({ stepId, runs: true, changed: false, stoppedBy: null, stoppedReason: null, ...more });
const step = (id: string, operation: string, name: string | null, more: object = {}) => ({ id, operation, parameters: name === null ? {} : { name }, proposedParameters: null, output: null, ...more });
const recipe = (...steps: object[]) => ({ recipe: { id: "r", steps } });
const ROADS = step("a", "buffer", "roads"), TOWNS = step("b", "clip", "towns"), SHAPES = step("c", "simplify", "shapes"), MIDDLES = step("d", "centroid", "middles");

describe("the question before a run", () => {
  it("names the nodes that run in their order, and what becomes of their datasets", () => {
    expect(runQuestion([plan("b"), plan("a")], recipe(ROADS, TOWNS))).toBe(
      `2 nodes run in this order: "towns" (Intersect / clip), "roads" (Buffer). They create or replace their output datasets.`);
    expect(runQuestion([plan("a")], recipe(ROADS))).toBe(`1 node runs: "roads" (Buffer). It creates or replaces its output dataset.`);
  });

  it("says which run with a change, which do not run, and why", () => {
    expect(runQuestion([
      plan("a", { changed: true }), plan("b"),
      plan("c", { runs: false, changed: true, stoppedBy: "invalid_request", stoppedReason: `The Simplify needs a "tolerance" parameter.` }),
      plan("d", { runs: false, stoppedBy: "c" }),
    ], recipe(ROADS, TOWNS, SHAPES, MIDDLES))).toBe([
      `2 nodes run in this order: "roads" (Buffer), "towns" (Intersect / clip). They create or replace their output datasets.`,
      `"roads" (Buffer) was changed and runs with the change.`,
      `"shapes" (Simplify) does not run: The Simplify needs a "tolerance" parameter.`,
      `"middles" (Centroid) does not run, because it needs "shapes" (Simplify).`,
    ].join(" "));
    expect(runQuestion([plan("a", { changed: true }), plan("b", { changed: true })], recipe(ROADS, TOWNS))).toContain(
      `"roads" (Buffer), "towns" (Intersect / clip) were changed and run with the change.`);
  });

  it("uses the name of the dataset a node has made, and does without a name or a node it cannot read", () => {
    const made = step("a", "buffer", "other", { output: { id: "t", name: "roads" } });
    expect(runQuestion([plan("a"), plan("b"), plan("gone")], recipe(made, step("b", "clip", null)))).toContain(`"roads" (Buffer), Intersect / clip, a node (gone).`);
    expect(runQuestion([plan("a")], undefined)).toBe("1 node runs: a node (a). It creates or replaces its output dataset.");
  });

  it("stays a text somebody can read, however many nodes and however long their names are", () => {
    const many = Array.from({ length: 300 }, (_, i) => step(`s${i}`, "buffer", `n${i}_${"x".repeat(5_000)}`));
    const said = runQuestion(many.map((each, i) => plan(each.id, i % 2 ? {} : { runs: false, stoppedBy: "x", stoppedReason: "y".repeat(5_000) })), recipe(...many));
    expect(said).toMatch(/^150 nodes run in this order: /);
    expect(said).toContain("and 142 more");
    expect(said).toContain("142 more nodes do not run.");
    expect(said.length).toBeLessThan(6_000);
  });
});
