/** Private browser memory has a terminal fence until the next document loads.
 * Stores register their own reset without pulling the builder into the shell. */
const resets = new Set<() => void>();
let closed = false;
let account: string | null = null;
/** The account and the session the page was served to, in one word; null
 * while the page knows of no session. */
let session: string | null = null;
export const ACCOUNT_STORAGE_KEY = "dezfil:account";
const TAB_ACCOUNT_KEY = "dezfil:tab-account";
/** The session this browser is in, for all its tabs: whoever signs out takes
 * it away with the rest, and so does the sign-in page (no-typed-text.tsx). */
export const SESSION_STORAGE_KEY = "dezfil:session";
/** What is typed and not saved (typed-text.ts), in the tab's store. The
 * session is part of each name, so what belongs to an earlier one is known
 * without reading it. */
export const TYPED_TEXT = "dezfil:typed:";
export const ACCOUNT_CHANGED_EVENT = "dezfil:account-changed";

/** The answer takes the reset away again. */
export function onPrivateReset(reset: () => void): () => void { resets.add(reset); return () => { resets.delete(reset); }; }
export function privateStateOpen(): boolean { return !closed; }
/** The account the page belongs to, once the server has named it. */
export function privateAccount(): string | null { return account; }

function storage(kind: "localStorage" | "sessionStorage"): Storage | undefined {
  try { return globalThis[kind]; } catch { return undefined; }
}
function read(store: Storage | undefined, key: string): string | null {
  try { return store?.getItem(key) ?? null; } catch { return null; }
}
function write(store: Storage | undefined, key: string, value: string): void {
  try { store?.setItem(key, value); } catch { /* Memory-only tabs still work. */ }
}
function clear(store: Storage | undefined, which = (key: string) => key.startsWith("dezfil:") || key.startsWith("dezfil.")): void {
  try {
    if (!store) return;
    const keys = Array.from({ length: store.length }, (_, index) => store.key(index));
    for (const key of keys) if (key !== null && which(key)) store.removeItem(key);
  } catch { /* A refused store cannot disclose a remembered draft. */ }
}

/** What the names of this session's typed text begin with, or null where the
 * tab keeps none: no session is known, a store refuses, or the session has
 * ended in another tab and this one has not heard of it yet. */
export function typedTextNames(): string | null {
  if (closed || session === null || read(storage("localStorage"), SESSION_STORAGE_KEY) !== session) return null;
  return `${TYPED_TEXT}${session}:`;
}
/** Takes the typed text of every other session out of the tab than the one
 * the browser is in by now; all of it where that is none. */
export function sweepTypedText(): void {
  const now = read(storage("localStorage"), SESSION_STORAGE_KEY);
  clear(storage("sessionStorage"), key => key.startsWith(TYPED_TEXT) && !(now && key.startsWith(`${TYPED_TEXT}${now}:`)));
}

/** Ends the page's private memory. With it goes the typed text that the tab
 * keeps, here and not where that is written: the page that hears of the end
 * may be one that never loaded a map. Only a page the browser took out of its
 * own cache ends with the session still standing, as far as it knows; the
 * document that follows asks the server, and finds the text. */
export function closePrivateState(over = true): void {
  closed = true;
  for (const reset of resets) reset();
  if (!over) { sweepTypedText(); return; }
  clear(storage("sessionStorage"), key => key.startsWith(TYPED_TEXT));
  // For a tab that shows a page nobody has to sign in for.
  const local = storage("localStorage");
  if (session !== null && read(local, SESSION_STORAGE_KEY) === session) clear(local, key => key === SESSION_STORAGE_KEY);
}

/** Called only after the server identity and a fresh session read agree.
 * Legacy unlabelled drafts cannot be attributed and are discarded once.
 * `servedTo` names the session the page was served to. */
export function openPrivateState(accountId: string, servedTo: string | null = null): void {
  const local = storage("localStorage"), tab = storage("sessionStorage");
  if (read(local, ACCOUNT_STORAGE_KEY) !== accountId || read(tab, TAB_ACCOUNT_KEY) !== accountId) {
    closePrivateState();
    if (read(local, ACCOUNT_STORAGE_KEY) !== accountId) clear(local);
    if (read(tab, TAB_ACCOUNT_KEY) !== accountId) clear(tab);
  }
  write(local, ACCOUNT_STORAGE_KEY, accountId);
  write(tab, TAB_ACCOUNT_KEY, accountId);
  account = accountId;
  session = servedTo === null ? null : `${accountId}.${servedTo}`;
  if (session !== null) write(local, SESSION_STORAGE_KEY, session);
  // Somebody may have signed out, and in again, while the tab was elsewhere.
  sweepTypedText();
  closed = false;
}

/** Entry and sign-out use this after the server accepts the change. Other
 * tabs also close immediately; focus/session checks cover unavailable storage. */
export function accountChanged(): void {
  closePrivateState();
  clear(storage("localStorage")); clear(storage("sessionStorage"));
  write(storage("localStorage"), ACCOUNT_STORAGE_KEY, "");
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
  if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(ACCOUNT_CHANGED_EVENT);
    channel.postMessage("changed"); channel.close();
  }
}
