import { pause } from "../server-wait";
import { leavesTyped } from "../ui/take-back";
import { departure, leaveWithout } from "./departure";
import { asksItself, traversalCovered, traversalKept, traversalTaker } from "./kept-traversals";
import { notTaken, pressBegins, savesOpen, savesRefused, sendSaves, unsavedStands, WRONG_TYPED } from "./open-saves";

/**
 * A Back or Forward that leaves the page.
 *
 * The browser has moved by the time the page hears of it, and the step ends
 * the document. A field that saves when it is left has not been left then:
 * what was typed in it would be gone without a word. So the page leaves the
 * field first, as a click beside it does, and the step waits for what that
 * sends. It goes on once the server has taken it. When it is refused, or no
 * answer comes for a while, the page goes back to its own place in the
 * history, with the field and the reason, and nothing it shows was lost. A
 * person who then steps again without typing means it: the browser asks its
 * own question, and the step goes on.
 *
 * With nothing typed and nothing on its way the step goes on at once.
 *
 * The browser shows the other page's address while it asks. Whoever stays has
 * the page back at its own, so a reload, a link and the next Back start from
 * the page that is on screen.
 *
 * A link to another page of the app ends no document, only the page with its
 * fields. Where a text stands on it that was not taken, or that cannot be sent
 * as it is, the link opens as a new document, so the browser asks before that
 * text goes. A page with a question of its own is left to ask it, and a change
 * on its way arrives without the page. A link that is pressed while a step
 * waits takes the step's place: the page goes back to its own address, and
 * there it is a link like any other.
 */

/** How long a step waits for the server. */
export const STEP_WAIT_MS = 4_000;
/** How long it waits without a word. */
export const STEP_SAID_MS = 500;
const ASK_MS = 25;
/** The answer is on screen, and what asks before leaving has let go. */
const DRAWN_MS = 60;

/** What the page says about a step: that it waits, or why it did not go. */
export type StepWords = "saving" | "unsaved" | null;

interface NavigationEntryLike { readonly key: string; readonly index: number }
interface NavigationLike extends Partial<EventTarget> { readonly currentEntry: NavigationEntryLike | null; entries?(): readonly NavigationEntryLike[] }
/** The page's place in the history: the browser's name for it where it has
 * one, and what puts it back where it has none. */
interface Place { readonly key: string | null; readonly state: unknown; readonly href: string }

function addressOf(link: Element): URL | null {
  try { return new URL(link.getAttribute("href") ?? "", window.location.href); } catch { return null; }
}
/** The link a press falls on that leads to a page of the app in this window;
 * null for any other press. */
function linkOf(event: MouseEvent): HTMLElement | null {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target as { closest?: (selector: string) => HTMLElement | null } | null;
  const link = typeof target?.closest === "function" ? target.closest("a[href]") : null;
  if (!link || link.hasAttribute("download") || (link.getAttribute("target") ?? "_self") !== "_self") return null;
  return addressOf(link)?.origin === new URL(window.location.href).origin ? link : null;
}
/** Where a link leads that opens another page than the one shown. */
function wayOut(link: Element): URL | null {
  const to = addressOf(link), here = new URL(window.location.href);
  return to && to.pathname + to.search !== here.pathname + here.search ? to : null;
}

export interface StepsAway {
  /** Leaves the page, once what was typed is saved. */
  away(): void;
  /** Ends the document at the address the browser shows. The browser may ask
   * first, and whoever stays has the page back at its own. */
  end(): void;
  /** Whether the step that just happened is part of one that waits, or the
   * page's own way back. */
  own(): boolean;
  stop(): void;
}

export function watchStepsAway({ go, over, say }: {
  /** Ends the document at the address the browser shows. */
  go: () => void;
  /** Whether the document is on its way out by itself. */
  over: () => boolean;
  say: (words: StepWords) => void;
}): StepsAway {
  const navigation = () => (window as unknown as { navigation?: NavigationLike }).navigation ?? null;
  let place: Place | null = null;
  let waiting = false, stopped = false;
  /** The page is on the way back to its place, and what is to happen there. */
  let returning: (() => void) | null = null;
  /** The document was to end at another place than the page's, and the
   * browser's last question to the page: whether it was to ask the person. */
  let out = false, asked: BeforeUnloadEvent | null = null;
  /** The step that waits, and where the browser stands for it. */
  let step = 0, steppedTo = "";
  let said: ReturnType<typeof setTimeout> | undefined;
  /** A step was brought back, and nothing typed since. */
  let broughtBack = false;

  /** Where the page stands, as of the last touch on it: by the time a step
   * is heard the browser shows another place. */
  const stand = () => {
    if (waiting || returning || outside() || over()) return;
    out = false;
    place = { key: navigation()?.currentEntry?.key ?? null, state: window.history?.state ?? null, href: window.location.href };
  };
  /** The browser has asked at another place than the page's, and has not told
   * the answer. The page is still used: the person stayed. */
  const outside = () => out && !!asked?.defaultPrevented;
  const typed = () => {
    broughtBack = false;
    if (outside() && !over()) home();
    stand();
  };
  const atPlace = () => {
    if (!place) return false;
    const key = navigation()?.currentEntry?.key ?? null;
    return key !== null && place.key !== null ? key === place.key : window.location.href === place.href;
  };
  const back = (then: () => void = () => {}) => {
    if (!place || atPlace()) { then(); return; }
    const from = navigation(), here = from?.currentEntry;
    const at = place.key && here && typeof from.entries === "function" ? from.entries().find((entry) => entry.key === place!.key) : undefined;
    if (at && here) { returning = then; window.history.go(at.index - here.index); return; }
    // No distance to go by: the same place again, with the router's own state
    // on it, so that the router has nothing to restore.
    window.history.pushState(place.state, "", place.href);
    then();
  };
  const home = (then?: () => void) => { out = false; back(then); };
  const end = () => {
    const browser = navigation();
    let calledOff = false;
    const hear = () => { calledOff = true; };
    out = true; asked = null;
    browser?.addEventListener?.("navigateerror", hear);
    go();
    browser?.removeEventListener?.("navigateerror", hear);
    // A browser that tells the answer has told it by now. It takes no step
    // before it is through with the one that was called off.
    if (calledOff) setTimeout(() => { if (outside() && !over()) home(); }, 0);
  };

  /** Leaves the field with the focus, and gives it back when it saves then
   * and something was typed in it. */
  const leaveField = (): HTMLElement | null => {
    const field = document.activeElement as HTMLElement | null;
    if (!field || typeof field.blur !== "function" || !("value" in field)) return null;
    const saves = leavesTyped(field);
    // Nothing to send from a button or a field as it was. They keep the
    // focus: a link that brings a file is heard as the end of a page too.
    if (!saves && (field.tagName === "BUTTON" || field.dataset.onLeave !== undefined)) return null;
    field.blur();
    return saves ? field : null;
  };
  const wrong = (field: Element | null | undefined) => !!field?.isConnected && field.getAttribute("aria-invalid") === "true";
  /** What stands on the page that the server does not have. */
  const unsaved = () => savesOpen() || notTaken();
  const takenBy = async (field: HTMLElement | null): Promise<"taken" | "refused" | "open"> => {
    const until = Date.now() + STEP_WAIT_MS;
    await pause(0);
    while (savesOpen() && Date.now() < until && !over()) await pause(ASK_MS);
    if (savesOpen()) return "open";
    await pause(DRAWN_MS);
    return savesRefused() || wrong(field) ? "refused" : "taken";
  };
  /** Into the field, or the one that the text has come back into. */
  const cursorInto = (field: HTMLElement | null) => {
    const at = field?.isConnected ? field : document.querySelector<HTMLElement>(WRONG_TYPED);
    at?.focus({ preventScroll: true });
  };
  /** The page says that a save is out for as long as it is. */
  const sayUntilSaved = async () => {
    say("unsaved");
    while (savesOpen() && broughtBack && !stopped && !waiting) await pause(ASK_MS * 10);
    if (!stopped && !waiting) say(null);
  };

  /** The step that waited is over, whatever becomes of the save. */
  const waitNoMore = () => {
    step += 1;
    waiting = false;
    clearTimeout(said);
    if (!stopped && !over()) say(null);
  };

  const away = () => {
    // The person has decided: what they give up is not sent once more.
    if (departure() === null && broughtBack && (unsaved() || wrong(document.activeElement))) leaveWithout("to ask");
    if (departure() !== null) { end(); return; }
    const field = leaveField();
    sendSaves();
    if (!field && !savesOpen() && !savesRefused()) { end(); return; }
    waiting = true;
    steppedTo = window.location.href;
    const mine = step;
    said = setTimeout(() => say("saving"), STEP_SAID_MS);
    void takenBy(field).then((how) => {
      if (mine !== step) return;
      waitNoMore();
      // Stepped forward again meanwhile: the page is where it was. Or a card
      // opened another page.
      if (stopped || over() || atPlace() || window.location.href !== steppedTo) return;
      if (how === "taken") { end(); return; }
      broughtBack = true;
      back();
      cursorInto(field);
      if (how === "open") void sayUntilSaved();
    });
  };
  const follow = (event: MouseEvent) => {
    const link = over() ? null : linkOf(event);
    if (!link) return;
    const elsewhere = waiting || returning !== null || outside();
    const to = wayOut(link);
    if (!elsewhere && (!to || asksItself() || !unsavedStands())) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!elsewhere) { window.location.assign(to!.href); return; }
    // Pressed once more where the page is at its own place.
    const press = () => link.click();
    if (returning) { returning = press; return; }
    if (waiting) waitNoMore();
    home(press);
  };
  const own = () => {
    if (returning) {
      const then = returning;
      returning = null;
      if (atPlace()) { setTimeout(then, 0); return true; }
    }
    if (waiting) steppedTo = window.location.href;
    // A step the page keeps takes its place along.
    else if (traversalCovered() || (!traversalTaker() && traversalKept())) stand();
    return waiting;
  };

  /** Has the browser ask. Whoever stays has the cursor where it was, once
   * it is known what became of the text, unless it is elsewhere by then. */
  const ask = (event: BeforeUnloadEvent, field: HTMLElement | null) => {
    event.preventDefault(); event.returnValue = "";
    if (field && "value" in field && field.tagName !== "BUTTON") void takenBy(field).then(() => {
      // The page can be gone by then, and its document with it.
      if (stopped || waiting || over()) return;
      if (!document.activeElement || document.activeElement === document.body) cursorInto(field);
    });
  };
  // A reload, a closed tab, or a Back into another document cannot wait, also
  // while a step does: what was typed is sent, and the browser asks while
  // anything is on its way, wherever the focus is by now, and while a text
  // stands on the page that was not taken or cannot be sent as it is. A text
  // that was brought back, and not typed since, was sent already.
  const unload = (event: BeforeUnloadEvent) => {
    if (over()) return;
    asked = event;
    if (departure() === "asked") return;
    const field = document.activeElement as HTMLElement | null;
    if (departure() === "to ask") { ask(event, field); return; }
    const typedWrong = wrong(field) && leavesTyped(field);
    if (!broughtBack) { leaveField(); sendSaves(); }
    if (typedWrong || unsaved()) ask(event, field);
  };
  const touches = ["pointerdown", "keydown", "focusin"] as const, presses = ["pointerdown", "keydown"] as const;
  for (const touch of touches) document.addEventListener(touch, stand, true);
  for (const begun of presses) document.addEventListener(begun, pressBegins, true);
  document.addEventListener("input", typed, true);
  document.addEventListener("click", follow, true);
  window.addEventListener("beforeunload", unload);
  return {
    away, end, own,
    stop() {
      stopped = true;
      for (const touch of touches) document.removeEventListener(touch, stand, true);
      for (const begun of presses) document.removeEventListener(begun, pressBegins, true);
      document.removeEventListener("input", typed, true);
      document.removeEventListener("click", follow, true);
      window.removeEventListener("beforeunload", unload);
    },
  };
}
