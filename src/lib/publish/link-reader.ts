import { requirePublicationScope, resolvePublication } from "./publication-scope";
import type { ReaderMap } from "./reader-requests";

/** A published map for whoever holds its link, or null where the token names
 * none. The token row is read for each request and again before its answer
 * goes out, so a link that was taken back answers nobody. */
export function linkReader(token: string): ReaderMap | null {
  const publication = resolvePublication(token);
  if (!publication) return null;
  const { map, layers, scope } = publication;
  return { map, layers, scope, confirm: () => { requirePublicationScope(scope); } };
}
