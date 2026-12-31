import { inPlainWords } from "@/lib/query/plain-engine";

/**
 * The one unreachable-server sentence: every fetch that fails without a
 * server-authored message reports the same way, varying only the action
 * that failed. Tests assert the rendered sentence as their own literal,
 * never through this helper.
 */
export function serverUnreachable(action: string): string {
  return `Couldn't ${action}. Is the server reachable?`;
}

/** What an answer means that carries none of the app's own words. A proxy
 * in front of the app gives such answers in its place. */
export function unexplainedAnswer(status: number): string {
  if (status === 429 || status === 503) return "The server is busy. Try again in a moment.";
  if (status === 502 || status === 504) return "The server did not answer.";
  return `Request failed (${status})`;
}

/** The server's one sentence for what does not exist and for what this person
 * may not reach: it does not say which. */
const NOT_FOUND = "The requested resource was not found.";
export const NO_LONGER_AVAILABLE = "This is no longer available.";

/** The server's reason as a screen says it. A sentence of the server's own
 * about the case is kept. The database's words get a sentence for a person
 * before them, with the names that were likely meant (`closest`); a note
 * shows that sentence and keeps the rest under Technical detail. */
export function screenWords(message: string, closest?: readonly string[]): string {
  return message === NOT_FOUND ? NO_LONGER_AVAILABLE : inPlainWords(message, closest);
}
