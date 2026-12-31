import { layerUnavailable } from "../builder/layer-failure";
import { failureWords, type FailureWords } from "./dashboard-state";

/**
 * What a widget, or a selection that was not applied, says of a failure on a
 * map in the workspace. Data that is not this person's to see is no fault, and
 * another try does not change it: they read what the map says of the layer
 * itself, with whom to ask where there is somebody.
 */
export const answerWords = (audience: "author" | "reader", ask: string | null): FailureWords => (failure) =>
  layerUnavailable({ ok: false, error: failure })
    ? { says: `Its data is not available to you.${ask ? ` ${ask}` : ""}`, again: false }
    : failureWords(audience)(failure);
