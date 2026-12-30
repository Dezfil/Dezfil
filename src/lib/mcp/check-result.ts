/** What the connection check found. A failure says who has to act: the
 * reader's connection, or the server that answered badly or not in time. */
export type McpCheckFailure = 'unreachable' | 'error' | 'timeout';
export type McpCheckResult = { tools: number } | { failure: McpCheckFailure };

const FAILURES: Readonly<Record<McpCheckFailure, string>> = {
  unreachable: 'This browser couldn’t reach the MCP server. Check your connection, then try again.',
  error: 'The MCP server answered with an error. Try again in a moment.',
  timeout: 'The MCP server didn’t answer in time. Try again in a moment.',
};

/** Which failure it was. The deadline comes first, since stopping the check
 * makes its requests fail too. */
export function checkFailure({ late, unanswered }: {
  /** The check ran into its deadline. */
  late: boolean;
  /** A request ended without an answer of any kind. */
  unanswered: boolean;
}): McpCheckFailure {
  if (late) return 'timeout';
  return unanswered ? 'unreachable' : 'error';
}

export function checkWords(result: McpCheckResult): string {
  return 'failure' in result ? FAILURES[result.failure] : `Connected. ${result.tools} tools available.`;
}
