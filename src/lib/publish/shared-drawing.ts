import { EvaluationCancelled } from "@/lib/api/errors";
import { collectInputs, type ArtifactInputs } from "@/lib/query/evaluation-inputs";
import { resolvedPublicationNamespace } from "@/lib/query/namespace";
import { queryRetentionGeneration, registerQueryStore } from "@/lib/query/retained";
import type { PublicationScope } from "./publication-scope";

/**
 * One drawing for all who ask for the same state of a published map at the
 * same time. A thousand readers of one link would be a thousand equal queries
 * beside each other in one memory budget, and some would be refused for it.
 *
 * Only the work is shared. Every reader is admitted and has the link resolved
 * before they come here, names the state they found, and has the link and the
 * state judged anew once the drawing is done. So a reader who comes after a
 * change names another state and never meets a drawing from before it.
 *
 * A drawing is known here while it runs and no longer: who comes after its
 * end draws anew, or is served by what the caller holds. One reader who leaves
 * takes nothing from the others; when the last has left, the drawing is
 * stopped. A failure reaches those who waited for it and nobody after them.
 *
 * Each kind of drawing is asked for by one route, so this module's own memory
 * holds them all. It is not put on the process for every server bundle: what
 * a drawing throws, and the names it leaves resolved, are its bundle's own.
 */
interface Shared { answer: Promise<unknown>; readers: number; stop: AbortController; turn: Promise<unknown> }
const drawings = new Map<string, Shared>();

function begin(name: string, draw: (signal: AbortSignal) => Promise<unknown>): Shared {
  const stop = new AbortController();
  const shared: Shared = { answer: (async () => draw(stop.signal))(), readers: 0, stop, turn: Promise.resolve() };
  drawings.set(name, shared);
  const over = () => forget(name, shared);
  shared.answer.then(over, over);
  return shared;
}
function forget(name: string, shared: Shared): void {
  if (drawings.get(name) === shared) drawings.delete(name);
}

/** The answer, or the reader's departure, whichever comes first. */
function unlessGone<T>(answer: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return answer;
  return new Promise<T>((resolve, reject) => {
    const leave = () => reject(new EvaluationCancelled());
    signal.addEventListener("abort", leave, { once: true });
    if (signal.aborted) leave();
    void answer.then(resolve, reject).finally(() => signal.removeEventListener("abort", leave));
  });
}

/** Does the work of this name, or waits for it where it is under way. `joined`
 * says that another reader began it. */
export async function together<T>(name: string, work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<{ done: T; joined: boolean }> {
  if (signal?.aborted) throw new EvaluationCancelled();
  const running = drawings.get(name), shared = running ?? begin(name, work);
  shared.readers++;
  try {
    const done = await unlessGone(shared.answer as Promise<T>, signal);
    // The first goes on at once, and the others one after another with what
    // else is asked of the server in between: an owner who takes the map back
    // does not wait for the last of its readers.
    const turn = shared.turn;
    shared.turn = turn.then(() => new Promise((resolve) => setImmediate(resolve)));
    await turn;
    return { done, joined: running !== undefined };
  } finally {
    // Nobody may join a drawing that is being stopped.
    if (--shared.readers === 0) { forget(name, shared); shared.stop.abort(); }
  }
}

/** How a drawing came out:
 *  - `settled`: it would come out the same for as long as the state stands;
 *  - `unfinished`: something in it failed, or its tiles are being prepared;
 *  - `pressed`: the same, for want of memory or time beside other queries,
 *    whether or not the rest of it moves;
 *  - `moves`: it comes out otherwise by itself (the clock, random rows);
 *  - `changed`: it read data the state does not name. A dataset changed under
 *    it, and may have changed back since. */
export type Outcome = "settled" | "unfinished" | "pressed" | "moves" | "changed";

export interface Drawing<T> {
  value: T;
  outcome: Outcome;
  inputs: ArtifactInputs;
  /** The retention generation it began in. */
  generation: number;
  /** Another reader began it, and this one may have it. */
  joined: boolean;
}

/** Whether a reader who only waited may be answered with it. A map that moves
 * by itself is drawn for each reader, and what was read of changed data is no
 * answer to one who may have come after the change was made and undone. */
export const answersOthers = (outcome: Outcome): boolean => outcome !== "moves" && outcome !== "changed";

/** Draws a publication, together with all who name this state of it now; by
 * itself where there is no name. `says` takes how it came out, and a drawing
 * that says nothing moves by itself. What was read is told by its datasets and
 * files: two of the map's own that change names and change back while they are
 * read are not noticed. */
export async function drawPublication<T>(scope: PublicationScope, state: string | null,
  draw: (says: (outcome: Outcome) => void, signal?: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<Drawing<T>> {
  const work = async (signal?: AbortSignal) => {
    const generation = queryRetentionGeneration(), named = resolvedPublicationNamespace(scope)?.datasets ?? [];
    let said: Outcome = "moves";
    const { value, inputs } = await collectInputs(() => draw((outcome) => { said = outcome; }, signal));
    const asNamed = state === null || inputs.datasets.every(({ id, file }) => named.some((dataset) => dataset.id === id && dataset.file === file));
    return { value, inputs, generation, outcome: asNamed ? said : "changed" as const };
  };
  if (state === null) return { ...await work(signal), joined: false };
  const { done, joined } = await together(state, work, signal);
  return { ...done, joined };
}

registerQueryStore({ drain: async () => { await Promise.allSettled([...drawings.values()].map(({ answer }) => answer)); }, busy: () => drawings.size > 0, clear: () => drawings.clear() });

/** In-process evidence only: each drawing under way, and its readers. */
export function sharedDrawingsForTests(): [name: string, readers: number][] { return [...drawings].map(([name, { readers }]) => [name, readers]); }
