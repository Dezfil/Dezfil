import { useEffect } from "react";

/**
 * What the page knows of a change that is not saved, for the card that takes
 * the page's place when it breaks: by then the page itself is gone and can say
 * nothing. Whoever holds such a change leaves a question here for as long as it
 * may stand, and React takes the broken page's questions away only after the
 * card is drawn.
 */
const questions = new Set<() => boolean>();

/** Leave a question; what comes back takes it away again. */
export function noteUnsaved(holds: () => boolean): () => void {
  questions.add(holds);
  return () => {
    questions.delete(holds);
  };
}

/** Leave the question for as long as something typed or picked here waits to be
 * saved. */
export function useUnsavedNote(holds: boolean): void {
  useEffect(() => (holds ? noteUnsaved(() => true) : undefined), [holds]);
}

export const unsavedKnown = (): boolean => [...questions].some((holds) => holds());
