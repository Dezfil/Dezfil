import { typedParts, type TypedPart } from "../ui/typed-parts";
import type { WorkflowListing } from "../workflow-model";
import { readNoteText, writeNoteText } from "./note-text";
import type { LayoutRead } from "./placement";
import { isNoteNode, noteNodeId, type FlowNode } from "./to-flow";

/**
 * The fields of a workflow that save when they are left, on a workflow that
 * somebody else changes meanwhile: its name, and a note's title and text. Both
 * are saved as one, so somebody's change of either is under what is typed. The
 * text is named as the note is on the canvas. As on a map, the page asks before it
 * goes on with a newer version whether that holds another text for the one
 * that is being typed.
 */
const NAME = "name";
export const noteTitlePart = (noteId: string) => `${noteNodeId(noteId)}/title`;

interface Held { recipe: WorkflowListing | null; layout: LayoutRead | null }
const storedAt = ({ recipe, layout }: Held, part: string) =>
  (part === NAME ? recipe?.name : layout?.notes.find(({ id }) => noteNodeId(id) === part || noteTitlePart(id) === part)?.text) ?? null;

export const typedOver = (known: Held, read: Held): boolean =>
  typedParts().some(({ part }) => part !== null && storedAt(known, part) !== storedAt(read, part));

/** What is typed, on the notes it is typed in and as the workflow's new name,
 * for the list of what is not saved. */
export function withTypedParts(nodes: readonly FlowNode[], typed: readonly TypedPart[]): { nodes: readonly FlowNode[]; name: string | null } {
  if (!typed.length) return { nodes, name: null };
  const texts = new Map(typed.map(({ part, text }) => [part, text]));
  return {
    name: texts.get(NAME)?.trim() || null,
    nodes: nodes.map((node) => {
      if (!isNoteNode(node)) return node;
      const { note } = node.data, was = readNoteText(note.text);
      const [title, body] = [texts.get(noteTitlePart(note.id)) ?? was.label ?? "", texts.get(node.id) ?? was.body];
      return { ...node, data: { ...node.data, note: { ...note, text: writeNoteText(note.text, title, body) } } };
    }),
  };
}
