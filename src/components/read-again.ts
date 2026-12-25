import { passesSoon, pause, retryAfterMs, waitAfter } from "./server-wait";

/** How long a read goes on asking a busy or starting server before the page
 * says that it could not be read. */
const BUSY_MS = 90_000;
/** The same for a server that cannot be reached at all. */
const GONE_MS = 10_000;

/**
 * Reads while the server is busy, starting or gone for a moment: asked
 * again, later each time and never sooner than the server says, and then
 * handed on as it is. For reads alone, since asking twice changes nothing.
 */
export async function readAgain(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<Response> {
  const began = Date.now(), signal = init.signal ?? undefined;
  for (let waits = 1; ; waits++) {
    const answer = await fetcher(path, init).catch((cause: unknown) => {
      if (signal?.aborted || (cause instanceof Error && cause.name === "AbortError")) throw cause;
      return { cause };
    });
    const lost = "cause" in answer;
    if (!lost && !passesSoon(answer)) return answer;
    const wait = waitAfter(waits, lost ? 0 : retryAfterMs(answer.headers));
    if (Date.now() - began + wait > (lost ? GONE_MS : BUSY_MS)) {
      if (lost) throw answer.cause;
      return answer;
    }
    await pause(wait, signal);
    signal?.throwIfAborted();
  }
}
