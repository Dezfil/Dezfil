import { waitAfter } from "../server-wait";

/** Not one of the app's own names, which a change of account clears. */
const KEY = "dezfil-reloads";
const FORGOTTEN_MS = 5 * 60_000;
/** A document younger than this has been loaded a moment ago. */
const YOUNG_MS = 5_000;

/** How often this tab has loaded itself anew in the last minutes. */
function reloads(now: number): number {
  try {
    const before = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { count?: unknown; at?: unknown } | null;
    const count = typeof before?.count === "number" && typeof before.at === "number" && now - before.at < FORGOTTEN_MS ? before.count : 0;
    sessionStorage.setItem(KEY, JSON.stringify({ count: count + 1, at: now }));
    return count;
  } catch {
    // Without a store the age of the document has to do.
    return performance.now() < YOUNG_MS ? 1 : 0;
  }
}

/**
 * How long a page waits before it loads itself anew: not at all the first
 * time, then longer each time. A page whose new copy meets what ended the
 * old one would otherwise load itself again and again, many times a second.
 */
export function waitBeforeReload(now = Date.now()): number {
  const count = reloads(now);
  return count === 0 ? 0 : waitAfter(count);
}
