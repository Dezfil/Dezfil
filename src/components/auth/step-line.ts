"use client";

import { createContext, useContext, useState } from "react";
import { SAVE_STATUS_EXIT_MS, type SaveStatusChannel } from "../ui/SaveStatusChip";
import { useLingering } from "../ui/use-lingering";
import type { StepWords } from "./steps-away";

/** What a Back or Forward that waits for a save says, or why it did not go. */
export const STEP_SAYS: Record<Exclude<StepWords, null>, string> = {
  saving: "Saving your change…",
  unsaved: "Your change is not saved yet. Go back again to leave without it.",
};

/** The words of a step that waits, for a page that has a place of its own
 * for what it says about its saves. */
export const StepSaid = createContext<StepWords>(null);

/** The same words as a line of a page's save chip. The page's own line over
 * the foot stands back while a chip shows this one (PrivateWorkspace.module.css)
 * and stays the one that is read out. `saving` is for the chip's own
 * "Saving…", which says the same. */
export function useStepLine(): { saving: boolean; line: SaveStatusChannel } {
  const step = useContext(StepSaid);
  const [last, setLast] = useState(step);
  if (step !== null && step !== last) setLast(step);
  const shown = useLingering(step !== null, SAVE_STATUS_EXIT_MS);
  const said = step ?? last;
  return {
    saving: step === "saving",
    line: {
      key: "step",
      on: step !== null,
      message: shown && said !== null ? { text: STEP_SAYS[said], ...(said === "unsaved" ? { tone: "warn" as const } : {}) } : null,
    },
  };
}
