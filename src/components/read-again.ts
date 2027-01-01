import { passesSoon, pause, pauseOrBack, retryAfterMs, waitAfter, whenShown } from "./server-wait";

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

/**
 * Asks until the server has answered, for what a form cannot go on without,
 * and for reads alone. A try without an answer, or with one that only says to
 * come back later, is told at once, for the page to say so meanwhile. Then it
 * is asked again, later each time, while somebody looks at the page, and as
 * soon as the browser has its connection back. `take` reads the answer, a
 * refusal too; where the answer breaks off on its way, there was none.
 */
export async function readUntilAnswered<T>(ask: () => Promise<Response>, { signal, take, unanswered }: {
  signal: AbortSignal;
  take: (answer: Response) => Promise<T>;
  unanswered?: (answer: Response | null) => void | Promise<void>;
}): Promise<T> {
  for (let tries = 1; ; tries += 1) {
    let later: Response | null = null;
    try {
      const answer = await ask();
      if (!passesSoon(answer)) return await take(answer);
      later = answer;
    } catch {
      signal.throwIfAborted();
    }
    await unanswered?.(later);
    if (await pauseOrBack(waitAfter(tries, later ? retryAfterMs(later.headers) : 0), signal)) tries = 0;
    await whenShown(signal);
    signal.throwIfAborted();
  }
}
