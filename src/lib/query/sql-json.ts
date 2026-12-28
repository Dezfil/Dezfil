// Node 24 preserves the original numeric token in reviver context. Keep it
// when JS numbers would round a BIGINT or DECIMAL during the AST round trip,
// or write a DOUBLE as a whole number, which the engine does not take for one.
const sourceJson = JSON as typeof JSON & { rawJSON(source: string): unknown };
export function parseSqlJson(text: string): Record<string, unknown> {
  return JSON.parse(text, (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === "number" && context?.source && !(Number.isSafeInteger(value) && /^-?\d+$/.test(context.source))
      ? sourceJson.rawJSON(context.source) : value);
}
