import { compareReleases, RELEASES_FRESH_MS } from "@/lib/overture/release-order";

/** Overture's releases as the server knows them. */
export interface ReleaseList {
  latest: string;
  /** Read from Overture within the last hours, or one that was read before,
   * or the one that came with the server. */
  source: "fresh" | "earlier" | "built_in";
  /** When Overture gave it; null for the built-in one. */
  readAt: string | null;
}

/** How much longer a list counts as just read, at a time on the clock that
 * wrote its reading time. */
export function freshForMs({ source, readAt }: ReleaseList, now: number): number {
  const age = source === "fresh" && readAt !== null ? now - Date.parse(readAt) : NaN;
  return Number.isNaN(age) ? 0 : Math.min(RELEASES_FRESH_MS, Math.max(0, RELEASES_FRESH_MS - age));
}

/** How one's own Overture table stands to Overture's releases. A newer one is
 * a newer one however old the list is; that there is none is only said by a
 * list that was just read. */
export function releaseLine(release: unknown, list: ReleaseList | null): { text: string; update: string | null } | null {
  if (typeof release !== "string" || list === null) return null;
  const order = compareReleases(list.latest, release);
  if (order > 0) return { text: `Release ${list.latest} is out.`, update: list.latest };
  return order === 0 && list.source === "fresh" ? { text: "This is the latest release.", update: null } : null;
}
