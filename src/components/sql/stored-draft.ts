import type { ReplacedQuery } from "./ReplacedQuery";
import { readStored, SQL_KEYS, writeStored } from "./sql-storage";

/** The text of the editor as this browser keeps it. */
export interface StoredDraft {
  text: string;
  /** The text the page itself had written, where this still is that: it stays
   * replaceable, so that a door from another page does the same twice. */
  seed: string | null;
  /** What it took the place of, while that can still be had back. */
  replaced: ReplacedQuery | null;
}

const stringAt = (from: unknown, key: string): string | null => {
  const value = from && typeof from === "object" ? (from as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value : null;
};

export function readDraft(): StoredDraft | null {
  const stored = readStored<unknown>(SQL_KEYS.draft, null);
  // A string alone is what was stored before the seed was.
  if (typeof stored === "string") return { text: stored, seed: null, replaced: null };
  const text = stringAt(stored, "text");
  if (text === null) return null;
  const old = (stored as { replaced?: unknown }).replaced, was = stringAt(old, "text"), words = stringAt(old, "words");
  return { text, seed: stringAt(stored, "seed"), replaced: was !== null && words !== null ? { text: was, seed: stringAt(old, "seed"), words } : null };
}

/** An empty editor is nothing to keep, unless it took the place of a query. */
export function writeDraft({ text, seed, replaced }: StoredDraft): void {
  const some = text.trim() !== "";
  writeStored(SQL_KEYS.draft, some || replaced ? { text: some ? text : "", seed: some ? seed : null, ...(replaced ? { replaced } : {}) } : null);
}
