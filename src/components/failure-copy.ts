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
