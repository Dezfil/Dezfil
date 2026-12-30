import { useState } from "react";

/**
 * A reader's own tries. `reads` counts the reads of the map that have ended:
 * a try is under way until the next one does, and is not made twice.
 */
export function useTryAgain(reads: number, ask: () => void): {
  trying: boolean;
  /** How many tries have had their answer. */
  answered: number;
  tryAgain: () => void;
} {
  const [last, setLast] = useState({ made: 0, reads: -1 });
  const trying = last.reads === reads;
  return {
    trying,
    answered: trying ? last.made - 1 : last.made,
    tryAgain: () => {
      if (trying) return;
      setLast({ made: last.made + 1, reads });
      ask();
    },
  };
}
