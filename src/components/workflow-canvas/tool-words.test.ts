import { describe, expect, it } from "vitest";
import { findOperation, type OperationDef, type OperationParameter } from "@/lib/operations/catalog";
import { carriedFields, required } from "@/lib/operations/compile-support";
import { formsOf } from "@/lib/operations/parameter-words";
import { PREDICATES, validateSpatialJoin, type SpatialJoinParams } from "@/lib/operations/spatial-join";
import { LOCATION_RELATIONS } from "@/lib/operations/proximity-verbs";
import { parameterSummary } from "@/lib/operations/summary";
import { helpLine, optionTitle, parameterTitle, whatIsMissing } from "../builder/drawer/operation-form";
import type { WorkflowStep } from "../workflow-model";
import { stepFacts } from "./node-facts";
import { changedValues } from "./node-panel-model";
import { stepOf } from "./canvas-fixtures";
import type { LayoutRead } from "./placement";
import type { FlowNode } from "./to-flow";
import { unsavedChanges, type UnsavedInput } from "./unsaved-changes";

/**
 * The settings of the tools that match two datasets, in every sentence that
 * can hold one: none of them falls back on the word a program sends.
 */

/** The words a program sends, wherever one of them is read as a word. */
const PROGRAM = /\b(?:left|right)[ _]key\b|\bcarr(?:y|ied|ies|ying)\b|\bpredicate\b|\bintersects\b|\bwithin[ _]distance\b|\btouches\b|\bcrosses\b|\boverlaps\b/i;
/** A refusal says the API's name too, in quotes: a program looks for it. */
const spoken = (sentence: string) => sentence.replace(/"(?:left_key|right_key|carry|predicate)"/g, "");

const JOINS = ["join_by_key", "spatial_join", "nearest_join"].map(findOperation);
const MATCHING = [...JOINS, findOperation("filter_by_location")];
const FILLED: Record<string, Record<string, unknown>> = {
  join_by_key: { left: "districts", right: "people", left_key: "name", right_key: "district", carry: ["population"], name: "rates" },
  spatial_join: { left: "districts", right: "racks", predicate: "contains", carry: [{ aggregate: "count" }, { aggregate: "sum", field: "stands" }], name: "joined" },
  nearest_join: { left: "districts", right: "racks", carry: ["stands"], max_distance: 500, name: "near" },
  filter_by_location: { input: "districts", mask: "racks", relation: "within", name: "kept" },
};
const settings = MATCHING.flatMap((operation) =>
  operation.parameters.filter((p) => p.name !== "name").map((parameter) => [`${operation.label}: ${parameter.name}`, operation, parameter] as const));
const choices = MATCHING.flatMap((operation) =>
  operation.parameters.flatMap((parameter) => (parameter.type === "enum" ? parameter.options! : []).map((option) => [`${operation.label}: ${option}`, operation, parameter, option] as const)));

const layout: LayoutRead = { steps: { s: { x: 0, y: 0 } }, sources: {}, notes: [], updatedAt: null };
const tile = { id: "s", type: "badge", position: { x: 0, y: 0 }, data: { member: { kind: "node", id: "s" } } } as unknown as FlowNode;
const stepWith = (operation: OperationDef, over: Partial<WorkflowStep> = {}) =>
  stepOf({ id: "s", operation: operation.id, parameters: FILLED[operation.id] }, 0, over);
/** What the card says of one setting typed over and not saved. */
const typedOver = (operation: OperationDef, change: Record<string, unknown>) =>
  unsavedChanges({
    nodes: [tile], layout, steps: [stepWith(operation)], operations: MATCHING,
    drafts: { get: () => ({ displayValues: { ...FILLED[operation.id], ...change } }) } as unknown as UnsavedInput["drafts"],
  })[0].facts;
const proposed = (operation: OperationDef, change: Record<string, unknown>) =>
  changedValues(stepWith(operation, { proposedParameters: { ...FILLED[operation.id], ...change } }), operation);

/** Another value than the one the step holds. */
function another(parameter: OperationParameter): unknown {
  if (parameter.type === "enum") return parameter.options!.find((option) => option !== "contains" && option !== "within");
  if (parameter.type === "column_list") return ["area_km2"];
  if (parameter.type === "field_list") return [{ aggregate: "count" }];
  return parameter.type === "field" ? "code" : parameter.type === "number" ? 900 : true;
}

describe("every setting of the tools that match two datasets", () => {
  it.each(settings)("%s has a shown name, and forms for sentences where it got one", (_name, operation, parameter) => {
    expect(parameterTitle(parameter)).not.toMatch(PROGRAM);
    expect(formsOf(operation.id, parameter.name) !== undefined).toBe(parameter.label !== undefined);
  });

  it.each(settings)("%s is asked for, changed, compared and listed without a program's word", (_name, operation, parameter) => {
    const without = { ...FILLED[operation.id], [parameter.name]: undefined };
    const step = stepWith(operation);
    const { inputs, settings: facts } = stepFacts(step, operation);
    const changed = proposed(operation, { [parameter.name]: another(parameter) });
    expect(changed).toHaveLength(1);
    const unsaved = typedOver(operation, { [parameter.name]: another(parameter) });
    expect(unsaved.length).toBeGreaterThan(0);
    for (const sentence of [
      ...whatIsMissing(operation, without),
      ...unsaved,
      ...changed.flatMap(({ name, was, now }) => [name, was, now]),
      ...[...inputs, ...facts].flatMap(({ name, value }) => [name, value]),
      helpLine(parameter.description),
    ]) expect(sentence).not.toMatch(PROGRAM);
  });

  it.each(MATCHING.map((operation) => [operation.label, operation] as const))("%s is described without a program's word", (_name, operation) => {
    for (const text of [operation.blurb, operation.description, ...operation.inputs.flatMap((input) => [input.label, input.description])])
      expect(text).not.toMatch(PROGRAM);
  });

  it("are asked for in whole sentences", () => {
    const [byKey, spatial] = JOINS;
    const asked = (operation: OperationDef, change: Record<string, unknown>) => whatIsMissing(operation, { ...FILLED[operation.id], ...change });
    expect(asked(byKey, { left_key: "", right_key: "" })).toEqual(["a column of the first dataset", "a column of the second dataset"]);
    expect(asked(spatial, { predicate: "", carry: [] })).toEqual(["how they match", "what to bring over"]);
    expect(asked(spatial, { carry: [{ aggregate: "sum" }] })).toEqual(["a column for each calculation"]);
    expect(whatIsMissing(findOperation("group_summarize"), { input: "a", group_by: ["b"], aggregates: [{ aggregate: "sum" }] })).toEqual(["a column for each calculation"]);
  });

  it("are said to have changed in whole sentences", () => {
    const [byKey, spatial, nearest] = JOINS;
    expect(typedOver(byKey, { left_key: "id", right_key: "id" })).toEqual(["The column of the first dataset changed.", "The column of the second dataset changed."]);
    expect(typedOver(byKey, { carry: ["population", "area_km2"] })).toEqual(["Added area_km2 to the columns to bring over."]);
    expect(typedOver(nearest, { carry: [] })).toEqual(["Removed stands from the columns to bring over."]);
    expect(typedOver(spatial, { predicate: "within", carry: [{ aggregate: "count" }] })).toEqual(["How they match changed.", "What to bring over changed."]);
  });

  it("stand beside their old value under the names the form shows", () => {
    const [byKey, spatial] = JOINS;
    expect(proposed(byKey, { left: "zones", left_key: "id", name: "other" })).toEqual([
      { name: "Rows to enrich", was: "districts", now: "zones" },
      { name: "Match this column", was: "name", now: "id" },
      { name: "Dataset name", was: "rates", now: "other" },
    ]);
    expect(proposed(spatial, { predicate: "touches" })).toEqual([
      { name: "Match when", was: "It contains the other", now: "They share only an edge or a point", plain: true },
    ]);
  });
});

describe("every relationship one can choose", () => {
  it("is what the engine offers, no more and no fewer", () => {
    expect(findOperation("spatial_join").parameters[0].options).toEqual([...PREDICATES]);
    expect(findOperation("filter_by_location").parameters[0].options).toEqual([...LOCATION_RELATIONS]);
  });

  it.each(choices)("%s has words, in the form, in the facts and in the step's summary", (_name, operation, parameter, option) => {
    expect(Object.keys(parameter.optionLabels!)).toEqual(parameter.options);
    const words = optionTitle(parameter, option);
    expect(words).toMatch(/^(They|It) /);
    const params = { ...FILLED[operation.id], [parameter.name]: option };
    expect(stepFacts(stepOf({ id: "s", operation: operation.id, parameters: params }, 0), operation).settings.find((fact) => fact.key === parameter.name)?.value).toBe(words);
    for (const more of [{}, { negate: true }, { carry: [] }]) expect(parameterSummary(operation, { ...params, ...more })).not.toMatch(PROGRAM);
  });

  it("says who is who under the choice", () => {
    for (const id of ["spatial_join", "filter_by_location"])
      expect(helpLine(findOperation(id).parameters[0].description)).toBe("“It” is a feature of the first dataset, “the other” one of the second.");
  });

  it.each([
    ["join_by_key", "left_key", "In the rows to enrich."],
    ["join_by_key", "right_key", "In the rows to take values from."],
    ["join_by_key", "carry", "Columns that the result gets as well."],
    ["nearest_join", "carry", "Columns that the result gets as well, from the nearest feature."],
    ["spatial_join", "carry", "Columns that the result gets as well, each worked out over the matched features: count, sum, mean, min, max or any value."],
  ])("says under a field which rows it reads, or what comes out: %s, %s", (id, name, line) => {
    expect(helpLine(findOperation(id).parameters.find((parameter) => parameter.name === name)!.description)).toBe(line);
  });

  it("leaves a choice without words as it is sent", () => {
    expect(optionTitle(findOperation("filter_rows").parameters[1], "not_equals")).toBe("not_equals");
    expect(optionTitle(findOperation("spatial_join").parameters[0], "constructor")).toBe("constructor");
  });
});

describe("what the server refuses", () => {
  const refused = (act: () => unknown) => {
    try { act(); } catch (error) { return (error as Error).message; }
    throw new Error("nothing is refused");
  };
  const table = (name: string) => ({ name, geometryColumn: "geom" }) as unknown as Parameters<typeof validateSpatialJoin>[1]["table"];
  const join = (carry: SpatialJoinParams["carry"]) => refused(() =>
    validateSpatialJoin({ left: "districts", right: "racks", predicate: "contains", carry },
      { table: table("districts"), columns: [{ name: "stands_sum", type: "BIGINT" }] },
      { table: table("racks"), columns: [{ name: "stands", type: "BIGINT" }, { name: "kind", type: "VARCHAR" }] }));

  it.each([
    ["a column not sent", () => refused(() => required("Join by key", "left_key", formsOf("join_by_key", "left_key")!.choose)), 'The Join by key needs a column of the first dataset ("left_key").'],
    ["no list", () => refused(() => carriedFields("count")), 'What to bring over ("carry") must be a list of values from the right input.'],
    ["no calculation", () => refused(() => carriedFields(["count"])), 'Value 1 to bring over must be an object with an "aggregate", and a "field" for every aggregate except count.'],
    ["nothing to bring over", () => join([]), 'Choose at least one value to bring over from "racks"; a join that brings nothing over would only repeat the left input.'],
    ["a name that is taken", () => join([{ aggregate: "sum", field: "stands" }]), 'The value to bring over would be called "stands_sum", which the left input already has. Give it another name.'],
    ["a name given twice", () => join([{ aggregate: "count" }, { aggregate: "count" }]), 'Two values to bring over would both be called "match_count".'],
  ])("is said in the form's words for %s", (_what, words, sentence) => {
    const said = words();
    expect(said).toBe(sentence);
    expect(spoken(said)).not.toMatch(PROGRAM);
  });
});
