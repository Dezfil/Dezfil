import { readApiFailure } from "../api";
import type { ProjectRecordWire } from "./home-read";

export type ProjectText = "name" | "note";
export type SavedText =
  | { record: ProjectRecordWire }
  /** Somebody saved another one after this one was opened: nothing is
   * changed, and this is the project as it is now. */
  | { record: ProjectRecordWire; newer: string };

const cut = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}\u2026` : text);
const TO_CHOOSE = "Enter saves yours instead, Escape keeps that one.";
function newerWords(field: ProjectText, now: string | null): string {
  if (field === "name") return `This project was renamed to \u201c${cut(now ?? "")}\u201d in the meantime. ${TO_CHOOSE}`;
  return now ? `The note was changed to \u201c${cut(now)}\u201d in the meantime. ${TO_CHOOSE}`
    : "The note was removed in the meantime. Enter saves yours, Escape leaves it out.";
}

/** Saves a project's name or note over the one it was typed on, and over no
 * newer one. */
export async function saveProjectText(id: string, field: ProjectText, text: string | null, was: string | null): Promise<SavedText> {
  const response = await fetch(`/api/projects/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ [field]: text, was: { [field]: was?.trim() || null } }),
  });
  if (response.ok) return { record: (await response.json()) as ProjectRecordWire };
  const { code, message } = await readApiFailure(response);
  const read = code === "stale_revision" ? await fetch(`/api/projects/${id}`, { cache: "no-store" }).catch(() => null) : null;
  if (!read?.ok) throw new Error(message);
  const record = (await read.json()) as ProjectRecordWire;
  return { record, newer: newerWords(field, record[field]) };
}
