import type { OperationDef } from "@/lib/operations/catalog";
import { formsOf, headed, type SettingForms } from "@/lib/operations/parameter-words";
import { parameterTitle } from "../builder/drawer/operation-form";
import { inOneBreath } from "../document-states/named";
import type { WorkflowStep } from "../workflow-model";
import type { EditDrafts } from "./edit-drafts";
import { effectiveParameters } from "./graph";
import { readNoteText } from "./note-text";
import type { LayoutNote, LayoutRead } from "./placement";
import { isNoteNode, type FlowNode } from "./to-flow";
import { savedPosition } from "./unsaved-layout";

/**
 * What on this page is not on the server, thing by thing, in words: what a
 * card names after a refused or failed save, and what the question before a
 * reload lists. Read from what the marks are read from, the nodes on the
 * canvas against the last accepted layout and the typed settings against
 * the last accepted steps, so the list and the marks cannot disagree.
 */
export interface UnsavedChange {
  id: string;
  kind: "step" | "source" | "note" | "name";
  /** What it is called where it stands. */
  name: string;
  /** What happened to it, a sentence each. */
  facts: string[];
  /** The text a person typed into it, which nothing else holds. */
  copy?: string;
}

export interface UnsavedInput {
  nodes: readonly FlowNode[];
  /** The last accepted layout, with the places the canvas opened on. */
  layout: LayoutRead | null;
  steps: readonly WorkflowStep[];
  operations: readonly OperationDef[];
  drafts?: Pick<EditDrafts, "get">;
  /** The workflow's new name, when that was not saved. */
  newName?: string | null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const words = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");
const listed = (names: string[]) => names.join(names.length === 2 ? " and " : ", ");

/** What happened to one setting, by its title or, where that is no word for a
 * sentence, by its own forms. */
function settingFacts(title: string, forms: SettingForms | undefined, before: unknown, after: unknown): string[] {
  const was = before ?? [], is = after ?? [];
  const subject = forms ? headed(forms.named) : title;
  if (!words(was) || !words(is)) return [`${subject} changed.`];
  const added = listed(is.filter((v) => !was.includes(v)));
  const removed = listed(was.filter((v) => !is.includes(v)));
  if (!added && !removed) return [`${subject} ${forms?.several ? "have" : "has"} a new order.`];
  return [
    ...(added ? [forms ? `Added ${added} to ${forms.named}.` : `${title} has ${added} added.`] : []),
    ...(removed ? [forms ? `Removed ${removed} from ${forms.named}.` : `${title} has ${removed} removed.`] : []),
  ];
}

function stepSettings(step: WorkflowStep, operation: OperationDef | undefined, drafts: UnsavedInput["drafts"]) {
  const typed = drafts?.get(step.id)?.displayValues;
  if (!typed) return { facts: [] as string[], copy: undefined };
  const saved = effectiveParameters(step);
  const titles = new Map([
    ...(operation?.inputs ?? []).map((input) => [input.name, input.label] as const),
    ...(operation?.parameters ?? []).map((p) => [p.name, parameterTitle(p)] as const),
  ]);
  const order = [...titles.keys()];
  const names = [...new Set([...order, ...Object.keys(saved), ...Object.keys(typed)])].filter((name) => !same(saved[name], typed[name]));
  return {
    facts: names.flatMap((name) =>
      name === "sql" ? ["Query changed."]
        : settingFacts(name === "name" ? "Dataset name" : titles.get(name) ?? parameterTitle({ name }), formsOf(step.operation, name), saved[name], typed[name])),
    copy: names.includes("sql") && typeof typed.sql === "string" ? typed.sql : undefined,
  };
}

/** A note by its label; a new note's own "note" says nothing of it. */
function noteTitle(note: LayoutNote): string {
  const { label } = readNoteText(note.text);
  return label && label.toLowerCase() !== "note" ? `Note “${label}”` : "Note";
}

function noteFacts(before: LayoutNote | undefined, after: LayoutNote): string[] {
  if (!before) return ["New note."];
  return [
    ...(before.text !== after.text ? ["New text."] : []),
    ...(before.x !== after.x || before.y !== after.y ? ["Moved."] : []),
    ...(before.w !== after.w || before.h !== after.h ? ["New size."] : []),
    ...(before.color !== after.color ? ["New color."] : []),
  ];
}

/** What a step is called in a sentence. Two steps of one kind are told apart
 * by what they make. */
export function stepTitle(step: WorkflowStep, steps: readonly WorkflowStep[], operations: readonly OperationDef[]): string {
  const label = operations.find((o) => o.id === step.operation)?.label ?? step.operation;
  const twin = steps.some((other) => other.id !== step.id && other.operation === step.operation);
  const makes = step.output?.name ?? effectiveParameters(step).name;
  return twin && typeof makes === "string" && makes ? `${label} (${makes})` : label;
}

export function unsavedChanges({ nodes, layout, steps, operations, drafts, newName }: UnsavedInput): UnsavedChange[] {
  const changes: Record<"steps" | "sources" | "notes", UnsavedChange[]> = { steps: [], sources: [], notes: [] };
  const movedSteps = new Set<string>(), shown = new Set<string>(), sources = new Set<string>();
  for (const node of nodes) {
    if (isNoteNode(node)) {
      const { note } = node.data;
      shown.add(note.id);
      const before = layout?.notes.find((saved) => saved.id === note.id);
      const facts = layout ? noteFacts(before, note) : [];
      const typed = facts.some((fact) => fact === "New text." || fact === "New note.") && readNoteText(note.text).body.trim() !== "";
      if (facts.length) changes.notes.push({ id: note.id, kind: "note", name: noteTitle(note), facts, ...(typed ? { copy: note.text } : {}) });
      continue;
    }
    const { member } = node.data;
    const saved = layout ? savedPosition(node, layout) : null;
    const moved = !!saved && (saved.x !== node.position.x || saved.y !== node.position.y);
    if (member.kind === "node") {
      if (moved) movedSteps.add(member.id);
      continue;
    }
    sources.add(member.name);
    if (layout && !saved) changes.sources.push({ id: member.id, kind: "source", name: member.name, facts: ["Added."] });
    else if (moved) changes.sources.push({ id: member.id, kind: "source", name: member.name, facts: ["Moved."] });
  }
  for (const step of steps) {
    const { facts, copy } = stepSettings(step, operations.find((o) => o.id === step.operation), drafts);
    const all = [...(movedSteps.has(step.id) ? ["Moved."] : []), ...facts];
    if (!all.length) continue;
    changes.steps.push({ id: step.id, kind: "step", name: stepTitle(step, steps, operations), facts: all, ...(copy ? { copy } : {}) });
  }
  for (const name of Object.keys(layout?.sources ?? {}))
    if (!sources.has(name) && !steps.some((step) => step.reads.includes(name))) changes.sources.push({ id: `src:${name}`, kind: "source", name, facts: ["Removed."] });
  for (const note of layout?.notes ?? [])
    if (!shown.has(note.id)) changes.notes.push({ id: note.id, kind: "note", name: noteTitle(note), facts: ["Removed."] });
  return [
    ...changes.steps, ...changes.sources, ...changes.notes,
    ...(newName ? [{ id: "name", kind: "name" as const, name: "The workflow’s name", facts: [`Renamed to “${newName}”.`], copy: newName }] : []),
  ];
}

/** The changed things in one breath: "Join by key and the note". */
export function changedNames(changes: readonly UnsavedChange[]): string {
  const notes = changes.filter((c) => c.kind === "note").length;
  return inOneBreath([
    ...changes.filter((c) => c.kind === "step" || c.kind === "source").map((c) => c.name),
    ...(notes === 1 ? ["the note"] : notes ? [`${notes} notes`] : []),
    ...(changes.some((c) => c.kind === "name") ? ["the name"] : []),
  ]);
}

/** What a refused save left behind, in the card's sentence; `seen` where the
 * canvas with its marks stands beside the card. */
export function refusedWords(changes: readonly UnsavedChange[], seen = true): string {
  if (changes.length === 0) return "Your last change is not saved.";
  // The name goes back to the saved one in the header, so nothing marks it.
  if (changes.every((c) => c.kind === "name")) return "Your new name for it is not saved.";
  return `Your changes to ${changedNames(changes)} are not saved. They are still here${seen ? ", marked unsaved" : " in a wider window"}.`;
}

/** Where a change stands after a save that failed. */
export function failedWords(changes: readonly UnsavedChange[]): string {
  const here = "but only on this page.";
  if (changes.length === 0) return "It is not stored on the server.";
  const placed = changes.every((c) => c.kind !== "note" && c.kind !== "name" && c.facts.every((f) => f === "Moved."));
  if (placed) return changes.length === 1 ? `${changes[0].name} is still where you put it, ${here}` : `The steps are still where you put them, ${here}`;
  if (changes.length > 1) return `Your changes to ${changedNames(changes)} are still here, ${here}`;
  const [only] = changes;
  return only.kind === "note"
    ? only.facts[0] === "Removed." ? "The note is gone from this page, but not from the server." : `Your note is still here, ${here}`
    : `${only.name} still has your change, ${here}`;
}
