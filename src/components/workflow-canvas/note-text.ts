/**
 * A note's text: the label read from a leading fenced block as the API
 * documents it, the body that remains, and the length in the API's own
 * measure. Pure; the rendering is the app's note markdown with the
 * canvas's additions, called by the note.
 */

/** The API's limit, in the measure it uses (a string's length). */
export const NOTE_TEXT_MAX = 4_000;

/** A new note holds nothing: its title and its text are the person's to write. */
export const NEW_NOTE_TEXT = "";

export interface NoteText {
  /** The label, trimmed; null when the text carries none. */
  label: string | null;
  /** The text without the leading block. */
  body: string;
}

const FENCE = "---";
const LABEL_LINE = /^\s*label\s*:/i;

/** The lines of the leading block, none where the text has no block, and what follows it. */
function parts(text: string): { block: string[]; body: string } {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const close = lines[0].trim() === FENCE ? lines.findIndex((l, i) => i > 0 && l.trim() === FENCE) : -1;
  return close < 0 ? { block: [], body: lines.join("\n") } : { block: lines.slice(1, close), body: lines.slice(close + 1).join("\n") };
}

/**
 * The leading block is fenced by `---` lines; its first `label:` line's
 * trimmed value is the label; a blank value or no such line is no label;
 * a leading `---` with no closing fence is body text.
 */
export function readNoteText(text: string): NoteText {
  const { block, body } = parts(text);
  const value = block.find((l) => LABEL_LINE.test(l))?.replace(LABEL_LINE, "").trim();
  return { label: value || null, body };
}

/** The text's length as the API counts it. */
export function noteLength(text: string): number {
  return text.length;
}

/** The text cut to the API's limit, in its measure. */
export function clampNoteText(text: string): string {
  return text.length > NOTE_TEXT_MAX ? text.slice(0, NOTE_TEXT_MAX) : text;
}

/**
 * A note's text with this title and this body: the title is the `label:` line
 * of the leading block, whose other lines stay as they were written. A note
 * without a title carries no block, except where its own first lines would
 * read as one: an empty block in front keeps them on the page.
 */
export function writeNoteText(was: string, title: string, body: string): string {
  const before = readNoteText(was);
  const now = title.trim();
  if (now === (before.label ?? "") && body === before.body) return was;
  const { block } = parts(was);
  const at = block.findIndex((l) => LABEL_LINE.test(l));
  block.splice(Math.max(at, 0), at < 0 ? 0 : 1, ...(now ? [`label: ${now}`] : []));
  if (block.length === 0 && parts(body).body === body) return body;
  return [FENCE, ...block, FENCE, body].join("\n");
}

/** The accessible name of a note: its label, or *Note*. */
export function noteName(text: string): string {
  const { label } = readNoteText(text);
  return label ? `Note, ${label}` : "Note";
}
