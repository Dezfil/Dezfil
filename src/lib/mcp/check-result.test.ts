import { expect, it } from 'vitest';
import { checkFailure, checkWords } from './check-result';
it.each([
  [{ late: false, unanswered: true }, 'unreachable', 'This browser couldn’t reach the MCP server. Check your connection, then try again.'],
  [{ late: false, unanswered: false }, 'error', 'The MCP server answered with an error. Try again in a moment.'],
  [{ late: true, unanswered: false }, 'timeout', 'The MCP server didn’t answer in time. Try again in a moment.'],
  [{ late: true, unanswered: true }, 'timeout', 'The MCP server didn’t answer in time. Try again in a moment.'],
] as const)('%o is said as %s', (seen, failure, words) => {
  expect(checkFailure(seen)).toBe(failure);
  expect(checkWords({ failure })).toBe(words);
});
it('counts the tools of a server that answered', () => {
  expect(checkWords({ tools: 166 })).toBe('Connected. 166 tools available.');
});
