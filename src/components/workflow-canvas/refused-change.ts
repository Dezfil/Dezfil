import { STALE_MESSAGE } from "../document-states/halt";
import { NEWER_VERSION } from "../document-states/halt-words";

/** Why the canvas did not make a change. The answer that something newer was
 * saved names neither the workflow nor the way on; the notice says both, as
 * the card does that offers the reload. */
export const refusedChange = ({ message }: { message: string }): string =>
  message === STALE_MESSAGE ? NEWER_VERSION : message;

/** The same for a node that was to go: which one, and that it is still there. */
export const notRemoved = (label: string, outcome: { message: string }): string =>
  `${label} was not removed. ${refusedChange(outcome)}`;
