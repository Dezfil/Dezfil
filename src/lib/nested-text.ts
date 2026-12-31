import { intervalsInWords, readsIntervals } from "./interval-text";

/**
 * A value that holds others, as a person reads it on the map: a list's items
 * one after the other, a row's values with their names, a group within in
 * brackets, and nothing for what is empty. A layer's answer carries such a
 * value as it is and its tiles as the text of its JSON, so the answer names
 * the type of each such field. Browser-safe.
 */

/** The fields of an answer whose values need their type to be read. */
export interface HeldTypes {
  /** The fields that hold time differences, whose text is the engine's. */
  intervals?: readonly string[];
  /** The type of each field that holds lists, rows, maps or documents. */
  nested?: Readonly<Record<string, string>>;
}

/** The type of a field whose values are not simply their own text. */
export function heldType({ intervals, nested }: HeldTypes, field: string): string | undefined {
  if (intervals?.includes(field)) return "INTERVAL";
  return nested && Object.hasOwn(nested, field) ? nested[field] : undefined;
}

/** Whether a column of this type holds lists, rows, maps or documents. */
export const isNestedType = (type: string): boolean => /\[\d*\]$|^(?:STRUCT|MAP|UNION)\(|^JSON$/.test(type);

const holdsNothing = (value: unknown): boolean =>
  value === null || value === undefined || (typeof value === "string" && value.trim() === "")
  || (typeof value === "object" && Object.values(value).every(holdsNothing));

function said(value: unknown, within: boolean): string {
  if (typeof value !== "object" || value === null) return String(value);
  if (Array.isArray(value)) {
    const items = value.filter((item) => !holdsNothing(item));
    const text = items.map((item) => said(item, within || items.length > 1)).join(", ");
    return within && items.length > 1 ? `(${text})` : text;
  }
  const text = Object.entries(value).filter(([, held]) => !holdsNothing(held))
    .map(([name, held]) => `${name}: ${said(held, true)}`).join(", ");
  return within ? `(${text})` : text;
}

/** The value a tile holds as text; a text that is no such value is itself. */
function unpacked(value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
  try { return JSON.parse(value); } catch { return value; }
}

/** One value that holds others as text; empty where nothing is in it. */
export function nestedText(value: unknown, type: string | undefined): string {
  const held = type === undefined ? value : unpacked(value);
  return holdsNothing(held) ? "" : said(intervalsInWords(held, type), false);
}

/** A field's value as the map writes it: a time difference in words, a value
 * that holds others as text, and every other one as it is. */
export function plainValue(value: unknown, type: string | undefined): unknown {
  if (value === null || value === undefined) return value;
  if (type === "INTERVAL") return typeof value === "string" ? readsIntervals(value) : value;
  return type !== undefined || typeof value === "object" ? nestedText(value, type) : value;
}
