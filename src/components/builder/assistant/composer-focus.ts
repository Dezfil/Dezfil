import { ASSISTANT_INPUT } from "./clear-control";
import type { TurnPhase } from "./turn-phase";

/**
 * Where focus lands when a control is disabled or removed under it
 * (hand-off table), extracted from `AssistantComposer.tsx` at the feature
 * that grew it: adds the picker, which is disabled at submission exactly as
 * the input is, and a rule with five cases inside an effect cannot be
 * walked.
 *
 * A control that loses focus this way drops it to the body with no blur, so
 * the *last landing* is what decides. Focus that is anywhere else is never
 * taken — that is a rule, not an omission, and it is checked.
 */

export type FocusPlace = "input" | "slot" | "card" | "picker" | "failure" | "pane" | "elsewhere";
export type FocusLanding = "input" | "slot" | null;

/** Classify the element focus landed on. The picker is read before the pane
 * because it is inside it, and a picker read as "pane" would get no hand-off
 * at submission. */
export function focusPlace(target: Element | null, isInput: boolean, isSlot: boolean): FocusPlace {
  if (isInput) return "input";
  if (isSlot) return "slot";
  if (!target) return "elsewhere";
  if (target.closest("[data-confirmation]")) return "card";
  if (target.closest("[data-model-choice]")) return "picker";
  if (target.closest("[data-reply-failure]")) return "failure";
  if (target.closest("[data-assistant-pane]")) return "pane";
  return "elsewhere";
}

/** Whether the person's focus is on nothing they can use: the page's body, or
 * the control under it that was just disabled. A browser may name that one
 * until it next draws, and lets go of it only then. */
export function focusLost(active: Element | null, body: Element): boolean {
  return active === null || active === body || active.matches(":disabled");
}

/** Whether the person is writing just now: the box holds words, and their focus
 * is in it or on what stands with it, the Send button and the choice of a
 * model. Nobody's card may take the box then. */
export function personIsWriting(input: string): boolean {
  return input !== "" && typeof document !== "undefined" && Boolean(document.activeElement?.closest("form")?.querySelector(`[${ASSISTANT_INPUT}]`));
}

/** Once the page is drawn. As the window gets the focus back, the page is hidden
 * until the server has said whose session this is, and nothing in it has the
 * focus then, the box somebody is writing in included. */
export function pageShown(): Promise<void> {
  const page = document.documentElement;
  return page.hidden ? new Promise((shown) => {
    const watch = new MutationObserver(() => { if (!page.hidden) { watch.disconnect(); shown(); } });
    watch.observe(page, { attributes: true, attributeFilter: ["hidden"] });
  }) : Promise.resolve();
}

const working = (phase: TurnPhase) => phase === "executing" || phase === "parked";

export function focusLanding(before: TurnPhase, phase: TurnPhase, focused: FocusPlace): FocusLanding {
  if (before === phase) return null;
  // A card that waited already is shown at rest, by no press of the person's:
  // the next key they press must not reach a button.
  if (phase === "parked" && before === "idle") return null;
  // Submission disabled the composer, the picker included, under the
  // person's focus, or Try again left with its reply: Stop takes it.
  if (working(phase) && before === "idle" && (focused === "input" || focused === "picker" || focused === "failure")) return "slot";
  // Confirm or Cancel removed the card's control under their focus and a
  // continuation started: Stop takes it.
  if (phase === "executing" && before === "parked" && focused === "card") return "slot";
  // Settlement turned a focused Stop into a disabled Send, or the settling
  // run's outcome door left under focus: the enabled input takes it. The
  // picker is not here — it was disabled at submission and its focus has
  // already gone to Stop, so there is nothing of its to hand back.
  if (phase === "idle" && (focused === "slot" || focused === "pane" || focused === "card")) return "input";
  return null;
}
