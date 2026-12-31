/**
 * One attempt to leave the document, from the moment the person has decided.
 *
 * Until then a page that is left sends what is typed and asks. Once the
 * person has said that what is not saved may go, by the page's own question
 * or by stepping out a second time, nothing is sent any more: a text that was
 * given up is not stored behind the question.
 *
 * The attempt can come to nothing: the browser's question is answered with
 * Stay, or there is no page before this one. The next touch shows that the
 * page is still in use, and everything is protected again as before.
 */

/** Whether the page has asked by itself, or the browser is still to ask. */
export type Departure = "asked" | "to ask";

const TOUCHES = ["pointerdown", "keydown", "click", "input"] as const;
let decided: Departure | null = null;

const stayed = (event: Event) => {
  // A key that is held since before the answer is no new touch.
  if ((event as KeyboardEvent).repeat) return;
  decided = null;
  for (const touch of TOUCHES) document.removeEventListener(touch, stayed, true);
};

/** The person has decided, and the document is about to end. */
export function leaveWithout(how: Departure): void {
  decided = how;
  if (typeof document === "undefined") return;
  for (const touch of TOUCHES) document.addEventListener(touch, stayed, true);
}

/** The attempt under way, or null while nobody has decided anything. */
export const departure = (): Departure | null => decided;
