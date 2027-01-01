/**
 * "Come back later", and when to come back. A server says it while it has
 * too much to do, and a proxy in front of it says it while the server
 * starts or is gone for a moment. Whoever asks again waits here first, so
 * that a server under load is asked less and less, never more.
 */

/** Too many requests, and the three a proxy gives for a server that did not
 * answer it. */
const LATER = new Set([429, 502, 503, 504]);

/** Whether an answer only says that there is none for now. */
export const isLater = (status: number): boolean => LATER.has(status);

/** Whether asking the same again soon can be of use. The app's own refusal
 * with one of these statuses names a state in its words (public access is
 * paused, say), which lasts; only "too many requests" passes by itself. */
export function passesSoon(response: Response): boolean {
  if (!isLater(response.status)) return false;
  return response.status === 429 || response.headers.has("retry-after") || !/json/.test(response.headers.get("content-type") ?? "");
}

const FIRST_MS = 1_000;
const LONGEST_MS = 60_000;
/** Up to this much of a wait is added at random, so that pages that met the
 * same pause do not all come back in the same moment. */
const SPREAD = 0.3;
/** The longest a browser's timer counts; a longer one ends at once. */
const TIMER_MS = 2 ** 31 - 1;

/** What Retry-After asks for, in milliseconds: it gives seconds or a date.
 * Nothing, or nothing that can be read, asks for nothing. */
export function retryAfterMs(headers: Headers, now = Date.now()): number {
  const value = headers.get("retry-after")?.trim();
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1_000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}

/** How long to wait after that many tries without an answer: twice as long
 * each time, up to a minute, and never less than the server asked for. */
export function waitAfter(tries: number, asked = 0, random = Math.random): number {
  const own = Math.min(LONGEST_MS, FIRST_MS * 2 ** Math.min(tries - 1, 10));
  return Math.min(TIMER_MS, Math.round(Math.max(own, asked) * (1 + SPREAD * random())));
}

/** Waits, or stops waiting as soon as the signal ends. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

/** Waits that long, or until the browser says that it has a connection again,
 * or until the signal ends. Answers whether the connection came back. */
export async function pauseOrBack(ms: number, signal?: AbortSignal): Promise<boolean> {
  const wait = new AbortController();
  let back = false;
  const online = () => { back = true; wait.abort(); }, over = () => wait.abort();
  window.addEventListener("online", online);
  signal?.addEventListener("abort", over);
  if (!signal?.aborted) await pause(ms, wait.signal);
  window.removeEventListener("online", online);
  signal?.removeEventListener("abort", over);
  return back;
}

/** Waits until the page was left and is looked at again, or until the signal
 * ends. */
export async function whenShownAgain(signal?: AbortSignal): Promise<void> {
  if (document.visibilityState !== "hidden" && !signal?.aborted) {
    await new Promise<void>((resolve) => {
      const look = () => {
        document.removeEventListener("visibilitychange", look);
        signal?.removeEventListener("abort", look);
        resolve();
      };
      document.addEventListener("visibilitychange", look);
      signal?.addEventListener("abort", look);
    });
  }
  await whenShown(signal);
}

/** Waits while nobody looks at the page, or until the signal ends. Answers
 * whether there was anything to wait for. */
export function whenShown(signal?: AbortSignal): Promise<boolean> {
  if (document.visibilityState !== "hidden" || signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const look = () => {
      if (document.visibilityState === "hidden" && !signal?.aborted) return;
      document.removeEventListener("visibilitychange", look);
      signal?.removeEventListener("abort", look);
      resolve(true);
    };
    document.addEventListener("visibilitychange", look);
    signal?.addEventListener("abort", look);
  });
}
