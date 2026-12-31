import { pause } from "../server-wait";
import { leavesTyped } from "../ui/take-back";
import { departure, leaveWithout } from "./departure";
import { savesOpen, savesRefused, sendSaves } from "./open-saves";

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
 */

/** How long a step waits for the server. */
export const STEP_WAIT_MS = 4_000;
/** How long it waits without a word. */
export const STEP_SAID_MS = 500;
const ASK_MS = 25;
/** The answer is on screen, and what asks before leaving has let go. */
const DRAWN_MS = 60;

/** A field that saves when it is left and holds what cannot be saved. */
const WRONG_TYPED = '[data-on-leave][aria-invalid="true"]';

/** What the page says about a step: that it waits, or why it did not go. */
export type StepWords = "saving" | "unsaved" | null;

interface NavigationEntryLike { readonly key: string; readonly index: number }
interface NavigationLike { readonly currentEntry: NavigationEntryLike | null; entries?(): readonly NavigationEntryLike[] }
/** The page's place in the history: the browser's name for it where it has
 * one, and what puts it back where it has none. */
interface Place { readonly key: string | null; readonly state: unknown; readonly href: string }

export interface StepsAway {
  /** Leaves the page, once what was typed is saved. */
  away(): void;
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
  let waiting = false, returning = false, stopped = false;
  /** A step was brought back, and nothing typed since. */
  let broughtBack = false;

  /** Where the page stands, as of the last touch on it: by the time a step
   * is heard the browser shows another place. */
  const stand = () => {
    if (waiting || returning || over()) return;
    place = { key: navigation()?.currentEntry?.key ?? null, state: window.history?.state ?? null, href: window.location.href };
  };
  const typed = () => { broughtBack = false; stand(); };
  const atPlace = () => {
    if (!place) return false;
    const key = navigation()?.currentEntry?.key ?? null;
    return key !== null && place.key !== null ? key === place.key : window.location.href === place.href;
  };
  const back = () => {
    if (!place || atPlace()) return;
    const from = navigation(), here = from?.currentEntry;
    const at = place.key && here && typeof from.entries === "function" ? from.entries().find((entry) => entry.key === place!.key) : undefined;
    if (at && here) { returning = true; window.history.go(at.index - here.index); return; }
    // No distance to go by: the same place again, with the router's own state
    // on it, so that the router has nothing to restore.
    window.history.pushState(place.state, "", place.href);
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
  const unsaved = () => savesOpen() || savesRefused() || document.querySelector(WRONG_TYPED) !== null;
  const takenBy = async (field: HTMLElement | null): Promise<"taken" | "refused" | "open"> => {
    const until = Date.now() + STEP_WAIT_MS;
    await pause(0);
    while (savesOpen() && Date.now() < until && !over()) await pause(ASK_MS);
    if (savesOpen()) return "open";
    await pause(DRAWN_MS);
    return savesRefused() || wrong(field) ? "refused" : "taken";
  };
  /** The page says that a save is out for as long as it is. */
  const sayUntilSaved = async () => {
    say("unsaved");
    while (savesOpen() && broughtBack && !stopped && !waiting) await pause(ASK_MS * 10);
    if (!stopped && !waiting) say(null);
  };

  const away = () => {
    // The person has decided: what they give up is not sent once more.
    if (departure() === null && broughtBack && (unsaved() || wrong(document.activeElement))) leaveWithout("to ask");
    if (departure() !== null) { go(); return; }
    const field = leaveField();
    sendSaves();
    if (!field && !savesOpen() && !savesRefused()) { go(); return; }
    waiting = true;
    const said = setTimeout(() => say("saving"), STEP_SAID_MS);
    void takenBy(field).then((how) => {
      clearTimeout(said);
      waiting = false;
      if (stopped || over()) return;
      say(null);
      // Stepped forward again meanwhile: the page is where it was.
      if (atPlace()) return;
      if (how === "taken") { go(); return; }
      broughtBack = true;
      back();
      const at = field?.isConnected ? field : document.querySelector<HTMLElement>(WRONG_TYPED);
      at?.focus({ preventScroll: true });
      if (how === "open") void sayUntilSaved();
    });
  };
  const own = () => {
    if (returning) { returning = false; if (atPlace()) return true; }
    return waiting;
  };

  const ask = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
  // A reload, a closed tab, or a Back into another document cannot wait, also
  // while a step does: what was typed is sent, and the browser asks while
  // anything is on its way, wherever the focus is by now, and while a text
  // stands on the page that was not taken or cannot be sent as it is. A text
  // that was brought back, and not typed since, was sent already.
  const unload = (event: BeforeUnloadEvent) => {
    if (over() || departure() === "asked") return;
    if (departure() === "to ask") { ask(event); return; }
    const typedWrong = wrong(document.activeElement) && leavesTyped(document.activeElement);
    if (!broughtBack) { leaveField(); sendSaves(); }
    if (typedWrong || unsaved()) ask(event);
  };
  const touches = ["pointerdown", "keydown", "focusin"] as const;
  for (const touch of touches) document.addEventListener(touch, stand, true);
  document.addEventListener("input", typed, true);
  window.addEventListener("beforeunload", unload);
  return {
    away, own,
    stop() {
      stopped = true;
      for (const touch of touches) document.removeEventListener(touch, stand, true);
      document.removeEventListener("input", typed, true);
      window.removeEventListener("beforeunload", unload);
    },
  };
}
