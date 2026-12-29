import { describe, expect, it } from "vitest";
import type { OperationDef } from "@/lib/operations/catalog";
import type { WorkflowStep } from "../workflow-model";
import type { LayoutRead } from "./placement";
import type { FlowNode } from "./to-flow";
import { changedNames, failedWords, refusedWords, unsavedChanges, type UnsavedInput } from "./unsaved-changes";

const operations = [
  { id: "join", label: "Join by key", inputs: [{ name: "left", label: "Rows to enrich" }], parameters: [{ name: "left_key" }, { name: "carry" }, { name: "name" }] },
  { id: "sql_step", label: "SQL step", inputs: [], parameters: [{ name: "sql" }, { name: "name" }] },
] as unknown as OperationDef[];
const step = (id: string, operation: string, parameters: Record<string, unknown>) =>
  ({ id, operation, parameters, proposedParameters: null, output: null, reads: [] }) as unknown as WorkflowStep;
const steps = [
  step("j", "join", { left: "a", left_key: "name", carry: ["population", "area_km2"], name: "rates" }),
  step("q", "sql_step", { sql: "SELECT 1", name: "one" }),
];
const note = { id: "n", text: "---\nlabel: Why\n---\nOld words", x: 0, y: 0, w: 200, h: 100, color: "yellow" as const };
const layout: LayoutRead = { steps: { j: { x: 0, y: 0 }, q: { x: 300, y: 0 } }, sources: { roads: { x: 0, y: 300 } }, notes: [note], updatedAt: null };
const tile = (id: string, x: number, y: number) => ({ id, type: "badge", position: { x, y }, data: { member: { kind: "node", id } } });
const source = (name: string, x: number, y: number) => ({ id: `src:${name}`, type: "source", position: { x, y }, data: { member: { kind: "source", id: `src:${name}`, name } } });
const noted = (changed: object) => ({ id: "note:n", type: "note", position: { x: 0, y: 0 }, data: { note: { ...note, ...changed } } });
const AT_REST = [tile("j", 0, 0), tile("q", 300, 0), source("roads", 0, 300), noted({})];
const typed = (values: Record<string, Record<string, unknown>>) =>
  ({ get: (id: string) => (values[id] ? { displayValues: values[id] } : null) }) as unknown as UnsavedInput["drafts"];
const read = (nodes: object[], more: Partial<UnsavedInput> = {}) =>
  unsavedChanges({ nodes: nodes as FlowNode[], layout, steps, operations, ...more });

describe("what is not saved", () => {
  it("is nothing on a page that agrees with the server", () => {
    expect(read(AT_REST)).toEqual([]);
    expect(read(AT_REST, { drafts: typed({ j: { ...steps[0].parameters } }) })).toEqual([]);
  });

  it("names a step that moved and what was set on it", () => {
    const nodes = [tile("j", 40, 150), ...AT_REST.slice(1)];
    const drafts = typed({ j: { ...steps[0].parameters, carry: ["population", "area_km2", "district"] } });
    expect(read(nodes, { drafts })).toEqual([{ id: "j", kind: "step", name: "Join by key", facts: ["Moved.", "Carry has district added."] }]);
  });

  it("says every kind of setting in words", () => {
    const facts = (values: Record<string, unknown>) => read(AT_REST, { drafts: typed({ j: { ...steps[0].parameters, ...values } }) })[0].facts;
    expect(facts({ carry: ["area_km2"] })).toEqual(["Carry has population removed."]);
    expect(facts({ carry: ["x", "y"] })).toEqual(["Carry has x and y added.", "Carry has population and area_km2 removed."]);
    expect(facts({ carry: ["area_km2", "population"] })).toEqual(["Carry has a new order."]);
    expect(facts({ left: "b", left_key: "id", name: "other" })).toEqual(["Rows to enrich changed.", "Left key changed.", "Dataset name changed."]);
  });

  it("offers the text nothing else holds: a query, a note, the name", () => {
    const changes = read([...AT_REST.slice(0, 3), noted({ text: "---\nlabel: Why\n---\nNew words", x: 20 })], {
      drafts: typed({ q: { sql: "SELECT 2", name: "one" } }), newName: "District rates",
    });
    expect(changes).toEqual([
      { id: "q", kind: "step", name: "SQL step", facts: ["Query changed."], copy: "SELECT 2" },
      { id: "n", kind: "note", name: "Note “Why”", facts: ["New text.", "Moved."], copy: "---\nlabel: Why\n---\nNew words" },
      { id: "name", kind: "name", name: "The workflow’s name", facts: ["Renamed to “District rates”."], copy: "District rates" },
    ]);
  });

  it("names what was put on the canvas and what was taken off it", () => {
    const changes = read([tile("j", 0, 0), tile("q", 300, 0), source("lakes", 9, 9), { id: "note:m", type: "note", position: { x: 0, y: 0 }, data: { note: { ...note, id: "m", text: "---\nlabel: note\n---\n" } } }]);
    expect(changes).toEqual([
      { id: "src:lakes", kind: "source", name: "lakes", facts: ["Added."] },
      { id: "src:roads", kind: "source", name: "roads", facts: ["Removed."] },
      { id: "m", kind: "note", name: "Note", facts: ["New note."] },
      { id: "n", kind: "note", name: "Note “Why”", facts: ["Removed."] },
    ]);
  });

  it("tells two steps of one kind apart by what they make", () => {
    const twins = [...steps, step("k", "join", { name: "shares" })];
    const changes = unsavedChanges({ nodes: [tile("j", 5, 5)] as unknown as FlowNode[], layout: { ...layout, sources: {}, notes: [] }, steps: twins, operations });
    expect(changes.map((c) => c.name)).toEqual(["Join by key (rates)"]);
  });
});

const change = (name: string, kind: "step" | "source" | "note" | "name" = "step", facts = ["Moved."]) => ({ id: name, name, kind, facts });
describe("the card's sentences", () => {
  it("name up to three things and count the rest", () => {
    expect(changedNames([change("A")])).toBe("A");
    expect(changedNames([change("Join by key"), change("Why", "note")])).toBe("Join by key and the note");
    expect(changedNames([change("A"), change("B"), change("x", "note"), change("y", "note")])).toBe("A, B and 2 notes");
    expect(changedNames(["A", "B", "C", "D", "E"].map((n) => change(n)))).toBe("A, B, C and 2 more");
  });

  it("say after a refusal what is not saved and that it is still here", () => {
    expect(refusedWords([change("Join by key"), change("Why", "note")])).toBe("Your changes to Join by key and the note are not saved. They are still here, marked unsaved.");
    expect(refusedWords([])).toBe("Your last change is not saved.");
    expect(refusedWords([change("name", "name", ["Renamed to “X”."])])).toBe("Your new name for it is not saved.");
  });

  it("say after a failure where the change is now", () => {
    expect(failedWords([change("Join by key")])).toBe("Join by key is still where you put it, but only on this page.");
    expect(failedWords([change("A"), change("roads", "source")])).toBe("The steps are still where you put them, but only on this page.");
    expect(failedWords([change("Join by key", "step", ["Carry changed."])])).toBe("Join by key still has your change, but only on this page.");
    expect(failedWords([change("Why", "note", ["New text."])])).toBe("Your note is still here, but only on this page.");
    expect(failedWords([change("Why", "note", ["Removed."])])).toBe("The note is gone from this page, but not from the server.");
    expect(failedWords([change("A"), change("Why", "note", ["New text."])])).toBe("Your changes to A and the note are still here, but only on this page.");
    expect(failedWords([])).toBe("It is not stored on the server.");
  });
});
