import { splitEngineWords, UNKNOWN_TABLE_MESSAGE } from "@/lib/query/engine-words";

/**
 * Why a query failed, in the few words that fit on a History card. Some
 * failures say it by their code. An SQL error says it only in its sentence,
 * so its reason is kept with the run; a run kept without one just failed.
 * Pure.
 */
export const FAILURE_REASONS = {
  table: "no such table",
  column: "no such column",
  function: "no such function",
  syntax: "a mistake in the SQL",
} as const;
export type FailureReason = keyof typeof FAILURE_REASONS;

const BY_CODE: Record<string, string> = {
  query_result_too_large: "too big to show",
  query_timeout: "took too long",
  request_timeout: "took too long",
  query_memory_exceeded: "needed too much memory",
  engine_memory_exceeded: "needed too much memory",
  sql_rejected: "not allowed here",
};

const BY_SENTENCE: readonly [RegExp, FailureReason][] = [
  [/^Binder Error: (?:Referenced column "[\s\S]*" not found|(?:Values list|Table) "[\s\S]*" does not have a column named)/i, "column"],
  [/^Catalog Error: [\w ]*Function with name [\s\S]* does not exist/i, "function"],
  [/^(?:(?:Parser|Syntax) Error: |syntax error |unterminated )/i, "syntax"],
];

/** The reason to keep with a failed run. */
export function failureReason(code: string, message: string): FailureReason | null {
  if (code !== "sql_error") return null;
  if (message === UNKNOWN_TABLE_MESSAGE) return "table";
  const said = splitEngineWords(message).engine ?? message;
  return BY_SENTENCE.find(([pattern]) => pattern.test(said))?.[1] ?? null;
}

/** What the card says. */
export function failureWords(code: string | null, reason: FailureReason | null): string {
  const why = reason ? FAILURE_REASONS[reason] : code !== null && Object.hasOwn(BY_CODE, code) ? BY_CODE[code] : null;
  return why ? `Failed: ${why}` : "Failed";
}
