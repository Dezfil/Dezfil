/** The name a sentence speaks of a person by: the first word of their name. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}
