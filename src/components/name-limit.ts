/** The longest name of a project, a workflow or a pasted basemap, as the
 * server takes it. */
export const NAME_LIMIT = 120;
/** The longest name of a person or of the instance. */
export const PERSON_NAME_LIMIT = 80;

/** The longest name of a palette. */
export const PALETTE_NAME_LIMIT = 60;

/** What is said of a name that is too long to keep, or null. The name stays
 * in its field: it is the person's to shorten, never cut for them. */
export function tooLong(name: string, limit: number): string | null {
  return name.trim().length > limit ? `At most ${limit} characters.` : null;
}
