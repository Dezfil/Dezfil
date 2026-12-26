/** The name a map has until somebody gives it one. */
export const UNTITLED_MAP = "Untitled map";

/** Whether nobody has named the map yet. */
export function isUntitled(name: string): boolean {
  return name.trim() === UNTITLED_MAP;
}
