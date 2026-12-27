import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { ApiError, EvaluationCancelled } from "@/lib/api/errors";
import { collectInputs, type ArtifactInputs } from "@/lib/query/evaluation-inputs";
import { resolvedPublicationNamespace } from "@/lib/query/namespace";
import { queryRetentionGeneration, registerQueryStore } from "@/lib/query/retained";
import { drawingLine } from "./drawing-line";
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
 * A few maps are drawn at once, and the others stand in line (drawing-line.ts).
 * The readers of a map share its place there too, whatever state each of them
 * found, and also where it has no name: once it is their turn the map is looked
 * up anew, and what is drawn is the state of that moment, read after all of
 * them came. So it is as new for each as for the first. A place whose readers
 * have all left is given up.
 *
 * What moves by itself, such as a query that reads the clock, is no answer to a
 * reader who came once its drawing had begun: it would be older than their
 * question. That is told by the time it began. Refused it, they come back here,
 * and whatever has begun since is new enough for all of them: so the next one is
 * for all, and nobody waits for a third unless the map is changed.
 *
 * Each kind of drawing is asked for by one route, so this module's own memory
 * holds them all. It is not put on the process for every server bundle: what
 * a drawing throws, and the names it leaves resolved, are its bundle's own.
 */
interface Shared {
  /** What it is known by: the state it draws, or its map while in line. */
  name: string | symbol;
  answer: Promise<unknown>;
  readers: number;
  stop: AbortController;
  turn: Promise<unknown>;
  /** Its turn in the line, until it has come. */
  inLine: Promise<void> | null;
  /** When it began to read; nothing is read of what is still in line. */
  began: number;
}
const drawings = new Map<string | symbol, Shared>();

/** How long after they asked a reader who stands in line is told to come back:
 * who has to stand there again, since the map was changed while it was drawn for
 * them, has what is left of the time. */
const IN_LINE_MS = 20_000;
/** And after how many seconds. */
const COME_BACK_S = 5;

function begin(name: string | symbol, draw: (shared: Shared) => Promise<unknown>, inLine: Promise<void> | null = null): Shared {
  const shared: Shared = { name, answer: Promise.resolve(), readers: 0, stop: new AbortController(), turn: Promise.resolve(), inLine, began: Infinity };
  drawings.set(name, shared);
  shared.answer = (async () => draw(shared))();
  const over = () => forget(shared);
  shared.answer.then(over, over);
  return shared;
}
function forget(shared: Shared): void {
  if (drawings.get(shared.name) === shared) drawings.delete(shared.name);
}
function rename(shared: Shared, name: string | symbol): void {
  forget(shared); shared.name = name; drawings.set(name, shared);
}

/** The answer, or the reader's departure, whichever comes first; and the end
 * of their time, where they have only so much. */
function unlessGone<T>(answer: Promise<T>, signal?: AbortSignal, ms?: number): Promise<T> {
  if (!signal && ms === undefined) return answer;
  return new Promise<T>((resolve, reject) => {
    const leave = () => reject(new EvaluationCancelled());
    const timer = ms === undefined ? undefined : setTimeout(() => reject(busy()), ms);
    signal?.addEventListener("abort", leave, { once: true });
    if (signal?.aborted) leave();
    void answer.then(resolve, reject).finally(() => { clearTimeout(timer); signal?.removeEventListener("abort", leave); });
  });
}
const busy = () => new ApiError("published_maps_busy", ERROR_CATALOGUE.published_maps_busy, 503, { retryAfter: COME_BACK_S });

/** Waits for a drawing as one of its readers, who `asked` at that time. */
async function join<T>(shared: Shared, signal?: AbortSignal, asked = performance.now()): Promise<T> {
  shared.readers++;
  try {
    if (shared.inLine) await unlessGone(shared.inLine, signal, Math.max(asked + IN_LINE_MS - performance.now(), 0));
    const done = await unlessGone(shared.answer as Promise<T>, signal);
    // The first goes on at once, and the others one after another with what
    // else is asked of the server in between: an owner who takes the map back
    // does not wait for the last of its readers.
    const turn = shared.turn;
    shared.turn = turn.then(() => new Promise((resolve) => setImmediate(resolve)));
    await turn;
    return done;
  } finally {
    // Nobody may join a drawing that is being stopped.
    if (--shared.readers === 0) { forget(shared); shared.stop.abort(); }
  }
}

/** Does the work of this name, or waits for it where it is under way. */
export async function together<T>(name: string, work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new EvaluationCancelled();
  return join<T>(drawings.get(name) ?? begin(name, ({ stop }) => work(stop.signal)), signal);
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
  /** It had begun when this reader asked, who may have it all the same. */
  joined: boolean;
}

/** Whether a reader who asked when it had begun may be answered with it. What
 * moves by itself has to be read after they asked, and what was read of changed
 * data is no answer to one who may have come after the change was made and
 * undone. */
export const answersOthers = (outcome: Outcome): boolean => outcome !== "moves" && outcome !== "changed";

/** A publication as it was found: whose reach draws it, the name of its state,
 * or null where that cannot be told, and what draws it. `says` takes how it came
 * out, and a drawing that says nothing moves by itself. */
export interface Standing<T> {
  scope: PublicationScope;
  state: string | null;
  draw(says: (outcome: Outcome) => void, signal: AbortSignal): Promise<T>;
}

/** Runs one drawing, and says what it read and how it came out. */
async function drawn<T>({ scope, state, draw }: Standing<T>, signal: AbortSignal): Promise<Omit<Drawing<T>, "joined">> {
  const generation = queryRetentionGeneration(), named = resolvedPublicationNamespace(scope)?.datasets ?? [];
  let said: Outcome = "moves";
  const { value, inputs } = await collectInputs(() => draw((outcome) => { said = outcome; }, signal));
  const asNamed = state === null || inputs.datasets.every(({ id, file }) => named.some((dataset) => dataset.id === id && dataset.file === file));
  return { value, inputs, generation, outcome: asNamed ? said : "changed" };
}

/** A name nobody else can ask for. */
const byItself = () => Symbol("by itself");

/** Begins a drawing in a place of its own, once there is one. */
function stand<T>(name: string | symbol, found: Standing<T>, look: (signal: AbortSignal) => Promise<Standing<T> | null>): Shared {
  const place = drawingLine().stand(found.scope.token);
  return begin(name, async (shared) => {
    const { signal } = shared.stop;
    try {
      let standing: Standing<T> | null = found;
      if (place.turn) {
        // Whoever draws already keeps the place until the engine has stopped.
        signal.addEventListener("abort", () => { if (shared.inLine) place.leave(); });
        await place.turn;
        shared.inLine = null;
        standing = await look(signal);
        if (!standing || (standing.state !== null && drawings.has(standing.state))) return null;
      }
      // From here on who comes later joins it only by the state it draws.
      shared.began = performance.now();
      rename(shared, standing.state ?? byItself());
      return await drawn(standing, signal);
    } finally {
      // The next one's turn comes when the first reader has gone on with this
      // drawing: the view that they hold may be all the next one needs.
      setImmediate(place.leave);
    }
  }, place.turn);
}

/** Draws a publication, together with all who name this state of it now or
 * wait for it in line. `link` is what its readers share in line, and `look`
 * finds it as it stands when its turn has come. Null for a reader who has to
 * look again: what they waited for is drawn or held by now, or is there no more.
 * `asked` is when the reader did, by `performance.now()`, before they looked for
 * the map: the same for each time that they come here with one question.
 *
 * What was read is told by its datasets and files: two of the map's own that
 * change names and change back while they are read are not noticed. */
export async function drawPublication<T>(link: string, found: Standing<T>, look: (signal: AbortSignal) => Promise<Standing<T> | null>,
  asked: number, signal?: AbortSignal): Promise<Drawing<T> | null> {
  if (signal?.aborted) throw new EvaluationCancelled();
  const line = `in line ${link}`, others = (found.state === null ? undefined : drawings.get(found.state)) ?? drawings.get(line);
  // Told before it is waited for: what is in line now begins after this.
  const joined = others !== undefined && others.began <= asked;
  const done = await join<Omit<Drawing<T>, "joined"> | null>(others ?? stand(line, found, look), signal, asked);
  return done && { ...done, joined };
}

registerQueryStore({ drain: async () => { await Promise.allSettled([...drawings.values()].map(({ answer }) => answer)); }, busy: () => drawings.size > 0, clear: () => drawings.clear() });

/** In-process evidence only: each drawing under way, and its readers. */
export function sharedDrawingsForTests(): [name: string, readers: number][] { return [...drawings].map(([name, { readers }]) => [String(name), readers]); }
