import { retryAfterMs } from "../server-wait";
import { formatClockFrom } from "../when";

/**
 * What a person reads after too many sign-in attempts: the time on their own
 * clock from which it works again. The answer says how long the wait is, and
 * that is counted from now: a browser whose clock runs ahead of the server's
 * would reach the server's own time too early. That time is used only where
 * the length is missing. Null for another refusal, or when no time can be told.
 */
export function tooManyAttempts(headers: Headers, error: { code: string; retryAt?: string }, now = Date.now()): string | null {
  if (error.code !== "rate_limited") return null;
  const wait = retryAfterMs(headers, now);
  const from = wait > 0 ? formatClockFrom(now + wait) : error.retryAt ? formatClockFrom(error.retryAt) : "";
  return from ? `Too many sign-in attempts. Try again at ${from}.` : null;
}
