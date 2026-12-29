import { THEME_STORAGE_KEY } from "./theme";

/** The theme and the look on the document's root, as attributes to put on the
 * one that takes its place. A document that never got as far as its theme has
 * the one this browser remembers. */
export function rootDress(): [name: string, value: string][] {
  if (typeof document === "undefined") return [];
  const kept = Array.from(document.documentElement.attributes, ({ name, value }): [string, string] => [name, value])
    .filter(([name]) => name === "data-theme" || name.startsWith("data-look-"));
  if (kept.some(([name]) => name === "data-theme")) return kept;
  try {
    if (localStorage.getItem(THEME_STORAGE_KEY) === "dark") kept.push(["data-theme", "dark"]);
  } catch {
    // Storage may be unavailable: light, as the app starts.
  }
  return kept;
}
