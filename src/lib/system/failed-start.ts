/** The cause of a failed start in one line. */
function causeOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { message, cause, code } = error as Error & { code?: unknown };
  const under = cause instanceof Error ? cause.message : typeof code === "string" && !message.includes(code) ? code : "";
  return (under ? `${message} (${under})` : message).replace(/\s+/g, " ").trim();
}

/** Ends the process after a start that failed. The framework's production
 * server never tries such a start again: it would answer every request with an
 * error until somebody ends it. Whoever runs Dezfil can start it anew once it has ended.
 * Where it failed is logged first, and the cause once, as the last line. */
export function endFailedStart(error: unknown): never {
  const frames = error instanceof Error ? error.stack?.split("\n").filter((line) => /^\s+at /.test(line)) ?? [] : [];
  if (frames.length) console.error(frames.join("\n"));
  console.error(`[start] Dezfil could not start: ${causeOf(error)}`);
  process.exit(1);
}
