import { ACCOUNT_CHANGED_EVENT, ACCOUNT_STORAGE_KEY, closePrivateState, openPrivateState } from "./private-state";
import { privateFetch } from "./private-fetch";
import { loadAnew } from "./load-anew";
import { endTraversalsWith, traversalKept, traversalTaker } from "./kept-traversals";
import { isLater, pause, retryAfterMs, waitAfter } from "../server-wait";
import { forgetReloadsSoon, waitBeforeReload } from "./reload-count";
import { watchStepsAway, type StepWords } from "./steps-away";

/** How long a Back or Forward held for the session read keeps the page
 * on screen before hiding it: a session read on the same server answers
 * well within it, so the page is hidden only when the read is slow. */
export const TRAVERSAL_GRACE_MS = 120;
/** How long the page is only hidden while the server owes an answer about
 * the session, before a line says what it is waiting for. */
export const WAIT_SAID_MS = 500;

/** The account the server names, or null when it names none. Undefined when
 * the server did not answer: it is busy, starting or gone, or the answer
 * was cut. That says nothing about the account. */
async function namedAccount(ask: () => Promise<Response>, asked: (ms: number) => void): Promise<string | null | undefined> {
  try {
    const response = await ask();
    if (isLater(response.status) || response.status >= 500) { asked(retryAfterMs(response.headers)); return undefined; }
    if (!response.ok) return null;
    const body = await response.json() as { account?: { id?: string } } | null;
    return body?.account?.id ?? null;
  } catch { return undefined; }
}

/** A document belongs to one account. A change ends that document, so Next's
 * route cache, React state, module caches and pending downloads cannot become
 * another person's workspace. No private children mount before the handshake. */
export function watchPrivateWorkspace(accountId: string, ready: (value: boolean) => void, waiting: (value: boolean) => void = () => {},
  /** What the page says about a Back or Forward that waits for a save. */
  stepping: (words: StepWords) => void = () => {},
  /** The session the page was served to (lib/auth/page-session.ts). */
  session: string | null = null): () => void {
  const transport = window.fetch.bind(window);
  const lifetime = new AbortController();
  let stopped = false, checking = 0, initialized = false;
  /** Back and Forward steps held until the session read agrees, each handing itself on. */
  let held: (() => void)[] = [];
  /** Whether one of them goes on to the router, which has a place of its own for where it leads. */
  let goesOn = false;
  let grace: ReturnType<typeof setTimeout> | null = null;
  /** A held step being handed on to the window's other listeners. */
  let replaying = false;
  /** Reads of the session the server did not answer, and the earliest the next may be sent. */
  let unanswered = 0, notBefore = 0;
  /** Whether the line that says what the page waits for is drawn, and the wait for it. */
  let saying = false;
  let said: ReturnType<typeof setTimeout> | null = null;
  /** What had the focus as the page was hidden. */
  let focused: Element | null = null;
  /** Where the page was scrolled to as it was hidden, while it is. */
  let place: { left: number; top: number } | null = null;
  let again: ReturnType<typeof setTimeout> | null = null;
  /** Stops what forgets the earlier reloads; null until the page is shown. */
  let keepCount: (() => void) | null = null;
  /** Hides all of the page, the line of a longer wait aside. What is not
   * drawn has no height, so a page that scrolls itself goes to its top. */
  const conceal = () => {
    if (initialized) place ??= { left: window.scrollX, top: window.scrollY };
    document.documentElement.hidden = !saying;
  };
  const say = (value: boolean) => {
    if (said) { clearTimeout(said); said = null; }
    if (saying === value) return;
    saying = value;
    document.documentElement.toggleAttribute("data-waiting", value);
    waiting(value);
  };
  /** The page as it was before the wait. */
  const reveal = () => {
    const [longer, had, stood] = [saying, focused, place];
    focused = null; place = null; unanswered = 0; notBefore = 0;
    say(false);
    document.documentElement.hidden = false;
    if (stood) window.scrollTo({ ...stood, behavior: "instant" });
    keepCount ??= forgetReloadsSoon();
    // A page that is not drawn keeps what is typed and open, but no focus: the
    // browser takes it at its next frame, which can come before a quick answer.
    const lost = document.activeElement === null || document.activeElement === document.body;
    if ((longer || lost) && had?.isConnected) (had as HTMLElement).focus({ preventScroll: true });
  };
  const release = () => {
    held = []; goesOn = false;
    if (grace) { clearTimeout(grace); grace = null; }
  };
  /** Ends the document: the account or its session is over, or, where `over`
   * says no, the browser has shown a page again that it had put away. */
  const reload = (over = true) => {
    if (stopped) return;
    stopped = true; checking++; release(); keepCount?.();
    conceal(); document.title = "Dezfil"; lifetime.abort(); closePrivateState(over); ready(false);
    // A page holding unsaved work must not ask to stay: what it held is gone.
    window.dispatchEvent(new Event(ACCOUNT_CHANGED_EVENT));
    const wait = waitBeforeReload();
    if (!wait) { loadAnew(); return; }
    say(true); conceal();
    again = setTimeout(loadAnew, wait);
  };
  /** A Back or Forward nobody keeps, or one a page let go: the document
   * reloads at the address the browser shows. Nothing is torn down first,
   * because a page holding unsaved work may have the browser ask before
   * leaving, and a person who answers Stay keeps the page as it was and
   * can still step again. The page hides as the document goes (pagehide). */
  const traverse = () => {
    if (stopped) return;
    loadAnew();
  };
  const steps = watchStepsAway({ go: traverse, over: () => stopped, say: stepping });
  const guarded = privateFetch(accountId, window.location.origin, transport, lifetime.signal, () => reload());
  window.fetch = guarded;
  /** Read the session; a changed or ended account ends the document, a
   * matching one shows it and hands on the steps held for it. A server that
   * does not answer has said neither: the page stays as it is, hidden, and
   * asks again after a while, each time later. `hide` keeps the page hidden
   * until the read agrees. */
  const check = async (hide = true) => {
    if (stopped) return;
    const version = ++checking;
    const over = () => stopped || version !== checking || lifetime.signal.aborted;
    focused ??= document.activeElement;
    if (hide) conceal();
    if (!saying) said ??= setTimeout(() => { said = null; say(true); conceal(); }, WAIT_SAID_MS);
    for (;;) {
      const wait = notBefore - Date.now();
      if (wait > 0) await pause(wait, lifetime.signal);
      // Nobody looks at a page in the background: it asks once it is looked at.
      if (over() || (unanswered > 0 && document.visibilityState === "hidden")) return;
      let asked = 0;
      const named = await namedAccount(
        () => transport("/api/auth/session", { cache: "no-store", signal: lifetime.signal }),
        (ms) => { asked = ms; },
      );
      if (over()) return;
      if (named === undefined) { notBefore = Date.now() + waitAfter(++unanswered, asked); continue; }
      if (named !== accountId) { reload(); return; }
      if (!initialized) { openPrivateState(accountId, session); initialized = true; ready(true); }
      const agreed = held;
      if (goesOn) place = null;
      release();
      reveal();
      for (const step of agreed) step();
      return;
    }
  };
  /** A kept step, handed to the window's other listeners (the router's
   * first) with the state it arrived with. */
  const replay = (step: Event) => {
    const state: unknown = (step as PopStateEvent).state ?? null;
    const again = typeof PopStateEvent === "function" ? new PopStateEvent("popstate", { state }) : Object.assign(new Event("popstate"), { state });
    replaying = true;
    try { window.dispatchEvent(again); } finally { replaying = false; }
  };
  const visibility = () => { if (document.visibilityState === "hidden") { focused ??= document.activeElement; conceal(); } else void check(); };
  const storage = (event: StorageEvent) => { if (event.key === ACCOUNT_STORAGE_KEY || event.key === null) reload(); };
  const pagehide = () => { conceal(); document.title = "Dezfil"; lifetime.abort(); };
  const pageshow = (event: PageTransitionEvent) => { if (event.persisted) reload(false); };
  const focus = () => { void check(); };
  // A Back or Forward restores a cached route, unless the page on screen
  // keeps it on what it already shows, or takes it itself to ask first.
  // A browser runs a window's popstate listeners in the order they were
  // added, capture or not; this one is added before the router's (the
  // workspace's effect runs before the app router's), so it is the one
  // place a step can be stopped before the router restores a route.
  //
  // Every step is stopped here. One nobody keeps or takes reloads the
  // document, so the router never starts restoring a route the reload
  // throws away; what was typed and not left yet is saved first
  // (steps-away.ts). One kept or taken stays in this document, so it waits
  // for a fresh read of the session, as on focus: when the read names
  // this document's account, a kept step goes on to the router and the
  // rest, and a taken one to the page that takes it; any other answer,
  // or none, ends the document, and the step goes nowhere. The page stays
  // shown while the read is quick and is hidden if it is not. A page that
  // took a step and lets it go on hands it back to the reload.
  const popstate = (event: Event) => {
    if (replaying) return;
    // Part of a step that waits for a save, or the page's own way back.
    if (steps.own()) { event.stopImmediatePropagation(); return; }
    const take = traversalTaker();
    const kept = !take && traversalKept();
    event.stopImmediatePropagation();
    if (!take && !kept) { steps.away(); return; }
    held.push(take ? () => take(event) : () => replay(event));
    goesOn ||= !take;
    grace ??= setTimeout(() => { grace = null; if (held.length && !stopped) conceal(); }, TRAVERSAL_GRACE_MS);
    void check(false);
  };
  const withdraw = endTraversalsWith(steps.end);
  const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(ACCOUNT_CHANGED_EVENT);
  const changed = () => reload();
  channel?.addEventListener("message", changed);
  window.addEventListener("storage", storage);
  window.addEventListener(ACCOUNT_CHANGED_EVENT, changed);
  window.addEventListener("focus", focus);
  window.addEventListener("pagehide", pagehide);
  window.addEventListener("pageshow", pageshow);
  window.addEventListener("popstate", popstate, true);
  document.addEventListener("visibilitychange", visibility);
  void check();
  return () => {
    stopped = true; checking++; lifetime.abort(); release();
    say(false); if (again) clearTimeout(again);
    keepCount?.();
    withdraw();
    steps.stop();
    if (window.fetch === guarded) window.fetch = transport;
    window.removeEventListener("storage", storage);
    window.removeEventListener(ACCOUNT_CHANGED_EVENT, changed);
    window.removeEventListener("focus", focus);
    window.removeEventListener("pagehide", pagehide);
    window.removeEventListener("pageshow", pageshow);
    window.removeEventListener("popstate", popstate, true);
    document.removeEventListener("visibilitychange", visibility);
    channel?.close();
  };
}
