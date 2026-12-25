/**
 * The browser title, the reference's compact hierarchy: an object page
 * never repeats its section; absent parts are skipped, never left as
 * empty separators.
 */
export function browserTitle(parts: {
  name?: string | null;
  project?: string | null;
  section?: string | null;
  instance?: string | null;
}): string {
  const tail = parts.instance?.trim() || "Dezfil";
  if (parts.name) {
    return [parts.name, parts.project || null, tail]
      .filter(Boolean)
      .join(" · ");
  }
  if (parts.section) return `${parts.section} · ${tail}`;
  return tail;
}
