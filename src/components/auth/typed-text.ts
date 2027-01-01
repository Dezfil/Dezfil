import { onPrivateReset, typedTextNames } from "./private-state";

/**
 * What a person typed in a map and did not save, kept in the browser's tab, so
 * that it is there again after a reload, after Back and Forward, and after the
 * map was left where the browser asks no question.
 *
 * It is the tab's own store and never leaves the browser. It belongs to one
 * session of one account: it goes when that ends, in this tab or in another
 * one, whatever page is shown by then (private-state.ts), and nothing is
 * written or read after that. Whoever holds the text takes it away once it is
 * used or given up.
 *
 * The page's memory leads. What is written here is a copy of it a moment after
 * the last key, and at once when the page is hidden or left: a phone ends a
 * page that is hidden without another word. A store that is full, off or
 * broken, and a copy that an older version of the app has written in another
 * form, leave everything as it is without one.
 */

/** Of the kept form. Another one is not read, and goes. */
const VERSION = 1;
const AFTER_MS = 400;
/** Somebody who never pauses is still written down this often. */
const AT_LATEST_MS = 2_000;
/** Characters kept at one place, and at all of them together: a browser gives
 * a tab about five million bytes, and the page needs some for itself. */
export const LONGEST = 256 * 1024;
export const IN_ALL = 1024 * 1024;
/** How many. The oldest make room. */
export const MOST = 24;

/** Whose text it is: a map, what was typed on it, and where there are several
 * of those, which one. */
export type TypedPlace = readonly [map: string, what: "query" | "tools" | "widgets", of?: string];

interface Waiting { make: () => unknown; since: number; timer: ReturnType<typeof setTimeout> }
const waiting = new Map<string, Waiting>();
const nameOf = (place: TypedPlace) => JSON.stringify(place);

function cancel(name: string): void {
  clearTimeout(waiting.get(name)?.timer);
  waiting.delete(name);
  if (!waiting.size) watch(false);
}
onPrivateReset(() => { for (const name of [...waiting.keys()]) cancel(name); });

/** All that waits is written down. */
export function writeTyped(): void { for (const name of [...waiting.keys()]) write(name); }
const hidden = () => { if (document.visibilityState === "hidden") writeTyped(); };
/** The page is listened to only while something waits. */
let watched: { page: Window; document: Document } | null = null;
function watch(on: boolean): void {
  if (on && !watched && typeof window !== "undefined" && typeof document !== "undefined") {
    watched = { page: window, document };
    watched.page.addEventListener("pagehide", writeTyped);
    watched.document.addEventListener("visibilitychange", hidden);
  } else if (!on && watched) {
    watched.page.removeEventListener("pagehide", writeTyped);
    watched.document.removeEventListener("visibilitychange", hidden);
    watched = null;
  }
}

const sizeOf = (key: string) => key.length + (sessionStorage.getItem(key)?.length ?? 0);
const writtenAt = (key: string): number => {
  try { return Number((JSON.parse(sessionStorage.getItem(key) ?? "null") as { at?: unknown } | null)?.at) || 0; } catch { return 0; }
};
/** The oldest texts go until there is room for this one. */
function makeRoom(names: string, key: string, size: number): void {
  const others = Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .filter((each): each is string => each !== null && each !== key && each.startsWith(names));
  let all = others.reduce((sum, each) => sum + sizeOf(each), size);
  if (others.length < MOST && all <= IN_ALL) return;
  const oldest = others.map((each) => ({ each, at: writtenAt(each) })).sort((a, b) => a.at - b.at);
  for (let left = others.length; oldest.length && (left >= MOST || all > IN_ALL); left -= 1) {
    const { each } = oldest.shift()!;
    all -= sizeOf(each);
    sessionStorage.removeItem(each);
  }
}

function remove(key: string): void {
  try { sessionStorage.removeItem(key); } catch { /* It holds nothing either. */ }
}

function write(name: string): void {
  const make = waiting.get(name)?.make;
  cancel(name);
  const names = typedTextNames();
  if (!make || names === null) return;
  const key = names + name;
  try {
    const text = make();
    const value = text === null ? null : JSON.stringify({ v: VERSION, at: Date.now(), text });
    if (value === null || value.length > LONGEST) { remove(key); return; }
    makeRoom(names, key, key.length + value.length);
    sessionStorage.setItem(key, value);
  } catch {
    // What stands there from before is not what is typed by now: better none.
    remove(key);
  }
}

/** Something was typed. `make` says what is to be kept of it as it is when it
 * is written, or null for nothing. `now` writes at once: a part of it was used
 * or given up, and is not to come back. */
export function keepTyped(place: TypedPlace, make: () => unknown, now = false): void {
  if (typedTextNames() === null) return;
  const name = nameOf(place), since = waiting.get(name)?.since ?? Date.now();
  clearTimeout(waiting.get(name)?.timer);
  const timer = setTimeout(() => write(name), Math.max(0, Math.min(AFTER_MS, since + AT_LATEST_MS - Date.now())));
  waiting.set(name, { make, since, timer });
  watch(true);
  if (now) write(name);
}

/** It was used or given up. A page whose session is over takes nothing away
 * by itself: that has been done for it, or the next document goes on. */
export function forgetTyped(place: TypedPlace): void {
  const name = nameOf(place);
  cancel(name);
  const names = typedTextNames();
  if (names !== null) remove(names + name);
}

/** Where several texts are kept at one place, those that fit there together,
 * in their order. The longest are left out, and do not take the others along. */
export function thatFit<T>(texts: readonly T[]): T[] {
  // Some room is for what stands around them.
  let left = LONGEST - 500;
  const sizes = new Map(texts.map((text) => [text, JSON.stringify(text).length + 1]));
  const fit = new Set([...sizes].sort(([, a], [, b]) => a - b).filter(([, size]) => (left -= size) >= 0).map(([text]) => text));
  return texts.filter((text) => fit.has(text));
}

/** What was typed there before this document, as it was kept: whoever asks
 * looks whether it is what it should be. Null for nothing. */
export function typedBefore(place: TypedPlace): unknown {
  const names = typedTextNames();
  if (names === null) return null;
  const key = names + nameOf(place);
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null") as { v?: unknown; text?: unknown } | null;
    if (value === null) return null;
    if (value.v === VERSION && value.text !== undefined) return value.text;
  } catch { /* Not ours, or cut. */ }
  remove(key);
  return null;
}
