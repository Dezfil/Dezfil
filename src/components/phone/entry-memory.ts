/**
 * What a page remembers on its entry in the browser's history. Back and
 * Forward load the page anew, and the entry is what they bring back with it.
 * What the router keeps there stays.
 */
const entry = (): Record<string, unknown> | null =>
  typeof window === "undefined" ? null : (window.history?.state as Record<string, unknown> | null | undefined) ?? null;

export const readEntry = (key: string): unknown => entry()?.[key];

export function writeEntry(key: string, value: unknown): void {
  if (typeof window === "undefined" || !window.history || readEntry(key) === value) return;
  window.history.replaceState({ ...entry(), [key]: value }, "");
}
