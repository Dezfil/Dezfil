import { earlierPlainName, plainName } from "@/lib/plain-name";

/**
 * Table names are derived from filenames, sanitized to valid SQL
 * identifiers, and deduplicated on collision — never a silent overwrite
 * (spec: Upload).
 */

const withoutEnding = (filename: string) => filename.replace(/\.[^.]*$/, "");

/** A name has to begin with a letter. */
const beginning = (name: string) => name.replace(/^(?=[0-9])/, "t");

/** The name that text gave a dataset through version 0.13.0. */
export const earlierTableName = (text: string): string => beginning(earlierPlainName(withoutEnding(text)));

export function deriveTableName(
  originalFilename: string,
  taken: ReadonlySet<string>,
): string {
  const stem = beginning(plainName(withoutEnding(originalFilename)));
  const base = stem || "table";

  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}_${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}
