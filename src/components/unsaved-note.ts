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

let typed = 0;
/** Leave the question for as long as something typed or picked here waits to be
 * saved. */
export function useUnsavedNote(holds: boolean): void {
  useEffect(() => {
    if (!holds) return;
    typed += 1;
    const forget = noteUnsaved(() => true);
    return () => { typed -= 1; forget(); };
  }, [holds]);
}
/** Whether an editor with something typed or picked stands open. A save that
 * is on its way by itself is none. */
export const typedKnown = (): boolean => typed > 0;

export const unsavedKnown = (): boolean => [...questions].some((holds) => holds());
