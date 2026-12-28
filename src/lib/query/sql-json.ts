// Node 24 preserves the original numeric token in reviver context. Keep it
// when JS numbers would round a BIGINT or DECIMAL during the AST round trip,
// and where they would write it otherwise: the engine takes 10.0 for the share
// of a sample, and no 10.
const sourceJson = JSON as typeof JSON & { rawJSON(source: string): unknown };
export function parseSqlJson(text: string): Record<string, unknown> {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && context?.source && String(value) !== context.source
      ? sourceJson.rawJSON(context.source) : value);
}
