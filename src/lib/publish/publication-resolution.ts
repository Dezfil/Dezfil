import { admitAccountWork, accountMaterialAvailable } from "@/lib/auth/account-deletion-admission";
import { registerQueryStore, queryRetentionGeneration } from "@/lib/query/retained";
import { resolvePublication } from "./publication-scope";
import { limits } from "@/lib/limits";
import { publicationRevision } from "@/lib/query/namespace";
import { forgetPublications } from "@/lib/query/publication-namespace";
import { collectInputs, type ArtifactInputs } from "@/lib/query/evaluation-inputs";
import { servableToPublication } from "@/lib/artifact-access";
import { publicationNamesResolved, publicationTag, resolvePublicationNames } from "./publication-tag";
import type { PublishedView } from "./publish-service";

type PublicationSnapshot = NonNullable<ReturnType<typeof resolvePublication>>;

// Freshness cache: published views are live within a documented bound. A cache
// hit within the bound returns instantly; a popular link cannot melt the
// instance. Unpublish invalidates by construction. Each entry keeps the
// evidence of what its assembly drew: every evaluation that ran for it.
interface CacheEntry {
  view: PublishedView;
  /** The tag the view goes out under; null where it may not be kept. */
  tag: string | null;
  mapId: string;
  revision: string;
  expiresAt: number;
  inputs: ArtifactInputs;
}
const cache = new Map<string, CacheEntry>();

/** Assembles a snapshot's view, and says so when it would come out the same
 * for as long as its inputs stay the same. */
type Assemble = (snapshot: PublicationSnapshot, settled: () => void) => Promise<PublishedView>;

/** What a reader is answered: the view, or null for one who holds it, and the
 * tag it may be kept under. */
export interface PublishedAnswer { view: PublishedView | null; tag: string | null }

export function invalidatePublishedToken(token: string): void {
  cache.delete(token);
}

/** What the view held for this token drew, or null when none is held. */
export function cachedPublicationInputs(token: string): ArtifactInputs | null {
  return cache.get(token)?.inputs ?? null;
}

/** Tests reset shared state. */
export function resetPublishCache(): void {
  cache.clear();
  forgetPublications();
}

/** A snapshot's revision with what its mounts are resolved from: a change of
 * the owner's reach, or of the map's SQL, retires an assembled view. */
function revisionOf(snapshot: PublicationSnapshot): string {
  return JSON.stringify([snapshot.revision, publicationRevision(snapshot.scope)]);
}

/** A publication's tag as it stands. An answer whose tag cannot be made goes
 * out without one, and says itself what is wrong. */
function tagOf(snapshot: PublicationSnapshot): string | null {
  try { return publicationTag(snapshot); } catch { return null; }
}

/**
 * Assemble the read-only view for a published token, or null if the token
 * does not resolve. Read-only by construction: this reads map/layer state and
 * renders; it never mutates. Served within the freshness bound from cache.
 *
 * A reader who holds the view as it would be assembled now is told so, and
 * nothing is assembled. The link is resolved for that as for any read.
 */
async function resolvePublishedAnswerWork(
  token: string,
  now: number,
  assemble: Assemble,
  holds: (tag: string) => boolean = () => false,
  signal?: AbortSignal,
): Promise<PublishedAnswer | null> {
  const answer = (view: PublishedView, tag: string | null): PublishedAnswer => ({ view: tag && holds(tag) ? null : view, tag });
  const generation = queryRetentionGeneration();
  let snapshot = resolvePublication(token);
  if (!snapshot) {
    invalidatePublishedToken(token);
    return null;
  }
  // A hit is served like any retained artifact: only while the link may
  // still be served everything the held view drew.
  const cached = cache.get(token);
  if (
    cached &&
    cached.mapId === snapshot.map.id &&
    cached.revision === revisionOf(snapshot) &&
    now < cached.expiresAt &&
    servableToPublication(snapshot.scope, cached.inputs)
  ) {
    return answer(cached.view, cached.tag);
  }

  // Assembly performs asynchronous queries. If durable state changes across
  // one pass, discard the mixed result and assemble again from the new
  // snapshot. Revocation returns null and can never repopulate the cache.
  while (true) {
    if (!publicationNamesResolved(snapshot.scope)) {
      // Without them the answer goes out as it is, only without a tag.
      await resolvePublicationNames(snapshot.scope, signal).catch(() => {});
      snapshot = resolvePublication(token);
      if (!snapshot) break;
    }
    const assembling: PublicationSnapshot = snapshot;
    const revision = revisionOf(assembling);
    const tag = tagOf(assembling);
    if (tag !== null && holds(tag)) return { view: null, tag };
    let settled = false;
    const { value: view, inputs } = await collectInputs(() => assemble(assembling, () => { settled = true; }));
    // This assembly was admitted before acceptance. Its read finishes once,
    // but cannot repopulate a retained view after the owner became unavailable.
    if (!accountMaterialAvailable(assembling.scope.ownerId)) return { view, tag: null };
    const current = resolvePublication(token);
    if (!current) break;
    if (current.map.id !== assembling.map.id || revisionOf(current) !== revision) {
      snapshot = current;
      continue;
    }
    // Data can change under an assembly without the map's state moving.
    const kept = settled && tag !== null && tagOf(current) === tag ? tag : null;
    if (generation === queryRetentionGeneration()) cache.set(token, {
      view,
      tag: kept,
      mapId: assembling.map.id,
      revision,
      expiresAt: now + limits.publishFreshnessS * 1000,
      inputs,
    });
    return answer(view, kept);
  }
  invalidatePublishedToken(token);
  return null;
}

const pending = new Set<Promise<unknown>>();
function track<T>(promise: Promise<T>): Promise<T> {
  pending.add(promise); void promise.then(() => pending.delete(promise), () => pending.delete(promise)); return promise;
}
export function resolvePublishedAnswer(...args: Parameters<typeof resolvePublishedAnswerWork>): ReturnType<typeof resolvePublishedAnswerWork> {
  const snapshot = resolvePublication(args[0]);
  if (!snapshot) return Promise.resolve(null);
  const admission = admitAccountWork([snapshot.scope.ownerId]);
  return track(resolvePublishedAnswerWork(...args).finally(() => admission.release()));
}
export async function resolvePublishedView(token: string, now: number, assemble: Assemble): Promise<PublishedView | null> {
  return (await resolvePublishedAnswer(token, now, assemble))?.view ?? null;
}
registerQueryStore({ drain: async () => { await Promise.allSettled([...pending]); }, busy: () => pending.size > 0, clear: () => cache.clear() });
export function publicationViewsForTests(): string[] { return [...cache.keys()]; }

export function publicationPendingForTests(): number { return pending.size; }

export function publicationViewForTests(token: string): PublishedView | undefined { return cache.get(token)?.view; }
