import { admitAccountWork, accountMaterialAvailable, type AccountWorkLease } from "@/lib/auth/account-deletion-admission";
import { registerQueryStore, queryRetentionGeneration } from "@/lib/query/retained";
import { resolvePublication } from "./publication-scope";
import { limits } from "@/lib/limits";
import { forgetPublications } from "@/lib/query/publication-namespace";
import type { ArtifactInputs } from "@/lib/query/evaluation-inputs";
import { servableToPublication } from "@/lib/artifact-access";
import { revisionOf, taggedPublication, tagOf, type Holds } from "./publication-tag";
import { answersOthers, drawPublication, type Drawing, type Outcome } from "./shared-drawing";
import type { PublishedView } from "./publish-service";

type PublicationSnapshot = NonNullable<ReturnType<typeof resolvePublication>>;

// Freshness cache: published views are live within a documented bound. A cache
// hit within the bound returns instantly; a popular link cannot melt the
// instance. Unpublish invalidates by construction. Each entry keeps the
// evidence of what its assembly drew: every evaluation that ran for it.
interface CacheEntry {
  /** The view as it goes out, written once for all who are sent it. */
  json: Buffer<ArrayBuffer>;
  /** The tag the view goes out under; null where it may not be kept. */
  tag: string | null;
  mapId: string;
  revision: string;
  expiresAt: number;
  inputs: ArtifactInputs;
}
const cache = new Map<string, CacheEntry & { over: NodeJS.Timeout }>();

/** The longest a timer counts; a longer one would end at once. */
const TIMER_MS = 2 ** 31 - 1;

/** Holds a view for so long, in the place of the one before. It goes when its
 * time is over, whether or not anybody asks for that map again: a large map's
 * view takes many megabytes. */
function hold(token: string, entry: CacheEntry, ms: number): void {
  letGo(token);
  cache.set(token, { ...entry, over: setTimeout(() => letGo(token), Math.min(ms, TIMER_MS)).unref() });
}
function letGo(token: string): void {
  clearTimeout(cache.get(token)?.over);
  cache.delete(token);
}
function letAllGo(): void {
  for (const token of [...cache.keys()]) letGo(token);
}

/** How long a view is held that lacks a layer only for what ran beside it. It
 * is over before a page asks again by itself (use-ask-again.ts, four seconds
 * at the least), and long enough that readers who come one after another do
 * not each have a layer asked for that this instance may never have room for. */
const PRESSED_HELD_S = 3;

/** Assembles a snapshot's view, and says how it came out. */
type Assemble = (snapshot: PublicationSnapshot, says: (outcome: Outcome) => void, signal?: AbortSignal) => Promise<PublishedView>;

/** What a reader is answered: the view's JSON, or null for one who holds it,
 * and the tag it may be kept under. */
export interface PublishedAnswer { json: Buffer<ArrayBuffer> | null; tag: string | null }

export function invalidatePublishedToken(token: string): void {
  letGo(token);
}

/** What the view held for this token drew, or null when none is held. */
export function cachedPublicationInputs(token: string): ArtifactInputs | null {
  return cache.get(token)?.inputs ?? null;
}

/** Tests reset shared state. */
export function resetPublishCache(): void {
  letAllGo();
  forgetPublications();
}

/** The view held for a token, where it may be served now: like any retained
 * artifact, only while the link may still be served everything it drew. */
function heldView(token: string, snapshot: PublicationSnapshot, now: number): CacheEntry | null {
  const cached = cache.get(token);
  return cached &&
    cached.mapId === snapshot.map.id &&
    cached.revision === revisionOf(snapshot) &&
    now < cached.expiresAt &&
    servableToPublication(snapshot.scope, cached.inputs)
    ? cached : null;
}

/**
 * Assemble the read-only view for a published token, or null if the token
 * does not resolve. Read-only by construction: this reads map/layer state and
 * renders; it never mutates. Served within the freshness bound from cache.
 *
 * A reader who holds the view as it would be assembled now is told so, and
 * nothing is assembled. The link is resolved for that as for any read. What
 * they hold is judged by the map as it stands and never by the view held
 * here, which may be older by the freshness bound: whoever serves the map
 * from a copy of their own has to learn of a change with the first question
 * after it. The held view is sent all the same where it is as the map stands.
 *
 * Readers who find the map in the same state at the same time wait for one
 * assembly (shared-drawing.ts). Each has resolved the link before, and has it
 * resolved again after: a link taken back meanwhile answers none of them.
 */
async function resolvePublishedAnswerWork(
  admitted: AccountWorkLease,
  token: string,
  now: number,
  assemble: Assemble,
  holds: Holds,
  signal?: AbortSignal,
): Promise<PublishedAnswer | null> {
  // Assembly performs asynchronous queries. If durable state changes across
  // one pass, discard the mixed result and begin again from the new state.
  // Revocation returns null and can never repopulate the cache.
  //
  // Time goes on for who waits: a held view is as old for them as for one who
  // comes in the moment they look at it.
  const came = Date.now(), at = () => now + Date.now() - came;
  for (let byItself: string | null = null; ;) {
    const looked = at(), snapshot = resolvePublication(token);
    if (!snapshot) break;
    const held = heldView(token, snapshot, looked);
    if (held && !holds) return { json: held.json, tag: held.tag };
    const standing = await taggedPublication(token, signal);
    if (!standing) break;
    const { publication: assembling, tag } = standing;
    const revision = revisionOf(assembling);
    if (tag !== null && holds?.(tag)) return { json: null, tag };
    // Looked for again: the names may have taken as long as another's drawing.
    const kept = heldView(token, assembling, at());
    if (kept && (kept.tag === null || kept.tag === tag)) return { json: kept.json, tag: kept.tag };
    // The revision too: a change that was undone leaves the tag as it was.
    const state = tag === null ? null : `view ${tag} ${revision}`;
    const drawing: Drawing<{ json: Buffer<ArrayBuffer>; began: number; ended: number }> = await drawPublication(assembling.scope, state === byItself ? null : state,
      async (says, signal) => ({ json: Buffer.from(JSON.stringify(await assemble(assembling, says, signal))), began: looked, ended: at() }), signal);
    const { value: { json, began, ended }, outcome, inputs, generation } = drawing;
    // Who waited for a drawing that is not for them is answered like one who
    // comes now: from the view held, or by a drawing of their own.
    if (drawing.joined && !answersOthers(outcome)) {
      if (outcome === "moves") byItself = state;
      continue;
    }
    const current = resolvePublication(token, undefined, admitted);
    if (!current) break;
    // This assembly was admitted before acceptance. Its read finishes once,
    // but cannot repopulate a retained view after the owner became unavailable.
    // What the owner did to the map before counts all the same. Their reach
    // cannot be compared any more: it ended with the acceptance.
    if (!accountMaterialAvailable(assembling.scope.ownerId)) {
      // The map may be somebody else's by now, and published still.
      if (current.revision !== assembling.revision) continue;
      return { json, tag: null };
    }
    if (current.map.id !== assembling.map.id || revisionOf(current) !== revision) continue;
    // Data can change under an assembly without the map's revision moving.
    const stands = tag === null || tagOf(current) === tag, sent = stands && outcome === "settled" ? tag : null;
    const until = outcome === "pressed" ? ended + Math.min(PRESSED_HELD_S, limits.publishFreshnessS) * 1000 : began + limits.publishFreshnessS * 1000;
    // Not held: a state that has passed, which would take the place of the
    // next one's view; what was read of changed data; and what is too old by
    // the time that this reader has their turn.
    if (generation === queryRetentionGeneration() && stands && outcome !== "changed" && at() < until) hold(token, {
      json,
      tag: sent,
      mapId: assembling.map.id,
      revision,
      expiresAt: until,
      inputs,
    }, until - at());
    return { json, tag: sent };
  }
  invalidatePublishedToken(token);
  return null;
}

const pending = new Set<Promise<unknown>>();
function track<T>(promise: Promise<T>): Promise<T> {
  pending.add(promise); void promise.then(() => pending.delete(promise), () => pending.delete(promise)); return promise;
}
export function resolvePublishedAnswer(token: string, now: number, assemble: Assemble, holds: Holds = null, signal?: AbortSignal): Promise<PublishedAnswer | null> {
  const snapshot = resolvePublication(token);
  if (!snapshot) return Promise.resolve(null);
  const admission = admitAccountWork([snapshot.scope.ownerId]);
  return track(resolvePublishedAnswerWork(admission, token, now, assemble, holds, signal).finally(() => admission.release()));
}
/** The view an answer's JSON spells. */
export function viewIn(answer: Pick<PublishedAnswer, "json"> | null | undefined): PublishedView | null {
  return answer?.json ? JSON.parse(answer.json.toString()) as PublishedView : null;
}
export async function resolvePublishedView(token: string, now: number, assemble: Assemble): Promise<PublishedView | null> {
  return viewIn(await resolvePublishedAnswer(token, now, assemble));
}
registerQueryStore({ drain: async () => { await Promise.allSettled([...pending]); }, busy: () => pending.size > 0, clear: letAllGo });
export function publicationViewsForTests(): string[] { return [...cache.keys()]; }

export function publicationPendingForTests(): number { return pending.size; }

export function publicationViewForTests(token: string): PublishedView | null { return viewIn(cache.get(token)); }
