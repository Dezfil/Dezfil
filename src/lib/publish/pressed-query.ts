import { ApiError } from "@/lib/api/errors";
import { inflightSettled, readsUnderWay } from "@/lib/query/inflight";

/** What a query is refused for when others hold the engine's memory or its
 * processors at the same time, and also when it asks for too much by itself. */
const MEMORY = "query_memory_exceeded";
const TIME = "query_timeout";
/** How long the others are waited for. A layer's tiles may take minutes. */
const OTHERS_MS = 10_000;

/** The queries that ran beside this one are done, or have had their time. */
async function afterOthers(signal?: AbortSignal): Promise<void> {
  const enough = Promise.withResolvers<void>(), stop = () => enough.resolve();
  const timer = setTimeout(stop, OTHERS_MS);
  signal?.addEventListener("abort", stop);
  if (signal?.aborted) stop();
  await Promise.race([inflightSettled(), enough.promise]);
  clearTimeout(timer);
  signal?.removeEventListener("abort", stop);
}

/** The queries of one drawing: how many were begun, and whose turn it is
 * among those that are asked again. */
export interface Turns { begun: number; last: Promise<unknown> }
export const newTurns = (): Turns => ({ begun: 0, last: Promise.resolve() });

/**
 * Asks one query of a drawing, which answers with its refusal or throws it.
 * Where it was refused memory while others ran beside it, it is asked once
 * more after them, and those of its drawing one after another. One that ran
 * out of time is not: it has kept its reader waiting for all of a query's time
 * already.
 *
 * `pressed` says that the last word on a query is a refusal it may owe to
 * others. One refused with nothing beside it is too large, and is not pressed.
 */
export async function pressedQuery<T>(turns: Turns, query: () => Promise<T>, refusal: (answer: T) => string | undefined,
  signal?: AbortSignal): Promise<{ answer: T; pressed: boolean }> {
  const attempt = async () => {
    const before = readsUnderWay() > 0, mine = ++turns.begun;
    const said = await query().then((answer) => ({ answer, refused: refusal(answer) }),
      (error: unknown) => ({ error, refused: error instanceof ApiError ? error.code : undefined }));
    if (said.refused !== MEMORY && said.refused !== TIME) return { ...said, pressed: false };
    // This one is counted itself until the end of the turn.
    await new Promise((resolve) => setImmediate(resolve));
    return { ...said, pressed: before || turns.begun > mine || readsUnderWay() > 0 };
  };
  let last = await attempt();
  if (last.pressed && last.refused === MEMORY) {
    const again = turns.last.then(async () => { await afterOthers(signal); return attempt(); });
    turns.last = again.catch(() => {});
    last = await again;
  }
  if ("error" in last) throw last.error;
  return { answer: last.answer, pressed: last.pressed };
}
