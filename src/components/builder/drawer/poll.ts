import { whenShown } from "../../server-wait";

/**
 * Waiting for a run to reach a terminal state.
 *
 * **A run outlives the request that started it**, so a surface watching one is
 * polling a resource rather than awaiting a response — and the two failure
 * modes that produces are both handled here rather than at each call site: a
 * poll that never stops because nothing is terminal, and a poll that keeps
 * running after the surface that wanted it is gone.
 *
 * There is deliberately no completion percentage to read (` `). What a caller
 * can honestly show is elapsed time, which is why this reports each reading
 * rather than only the last.
 */
export interface PollOptions<T> {
  read: (signal?: AbortSignal) => Promise<T>;
  done: (value: T) => boolean;
  /** Reported for every reading, terminal or not. */
  onReading?: (value: T) => void;
  intervalMs?: number;
  /** How long to keep asking before giving up on the surface's behalf. The run
   * itself is unaffected — it is in the lane, and its outcome stays readable. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** How long to ask on after an answer was lost, and which failures are
   * that. The time starts anew with every answer that comes. Without it the
   * first failure ends the poll. */
  patience?: { forMs: number; lost: (cause: unknown) => boolean };
  /** Ask nothing while nobody looks at the page. */
  whileShown?: boolean;
}

/** Between two questions while no answer comes. */
const LOST_INTERVAL_MS = 2_000;
/** How long one question may stay without an answer: a cut line says nothing
 * by itself for minutes. */
const LOST_AFTER_MS = 10_000;

export class PollAbandoned extends Error {
  constructor() {
    super(
      "This run is taking longer than expected. It is still running; its " +
        "outcome stays readable from the recipe.",
    );
    this.name = "PollAbandoned";
  }
}

export async function pollUntilTerminal<T>({
  read,
  done,
  onReading,
  intervalMs = 700,
  timeoutMs = 15 * 60 * 1000,
  signal,
  patience,
  whileShown = false,
}: PollOptions<T>): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lostSince: number | null = null;
  const goOn = () => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  };
  const pause = async (ms: number) => {
    goOn();
    await new Promise((resolve) => setTimeout(resolve, ms));
    goOn();
  };
  for (;;) {
    if (whileShown) {
      await whenShown(signal);
      goOn();
    }
    let value: T;
    try {
      value = await read(patience ? heardFor(LOST_AFTER_MS, signal) : signal);
    } catch (cause) {
      goOn();
      if (!patience?.lost(cause)) throw cause;
      lostSince ??= Date.now();
      if (Date.now() - lostSince >= patience.forMs) throw cause;
      await pause(LOST_INTERVAL_MS);
      continue;
    }
    lostSince = null;
    onReading?.(value);
    if (done(value)) return value;
    goOn();
    if (Date.now() > deadline) throw new PollAbandoned();
    await pause(intervalMs);
  }
}

/** Ends with the poll, or when no answer came in time. */
function heardFor(ms: number, signal?: AbortSignal): AbortSignal {
  const late = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, late]) : late;
}
