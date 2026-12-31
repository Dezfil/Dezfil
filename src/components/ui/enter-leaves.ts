import type { KeyboardEvent } from "react";
import { flushSync } from "react-dom";

/**
 * Enter in a field that saves as it is left: the field is left. Where what was
 * typed is refused the person is still at it, so the cursor is in the field
 * again: Escape takes the text back, and Enter tries once more. A place whose
 * refusal comes later, from the server, looks after its own cursor.
 */
export function enterLeaves(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key !== "Enter") return;
  const field = event.currentTarget;
  // What leaving it came to stands on the field right after.
  flushSync(() => field.blur());
  const nowhere = document.activeElement === null || document.activeElement === document.body;
  if (field.isConnected && field.getAttribute("aria-invalid") === "true" && nowhere) field.focus({ preventScroll: true });
}
