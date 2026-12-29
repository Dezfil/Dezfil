"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentSequence } from "../document-sequence";
import type { LastChange } from "../sharing/LastChanged";

/** Who saved the newer version a save was refused for: a refusal names
 * nobody, so the document is asked, once more when the person means to
 * reload. `later` is the answer to the last question: undefined before the
 * first has come, and null when the last got none, since somebody
 * else may have saved in between. `known` is the last answer there was. What
 * the page holds is not touched. `read` keeps its identity between renders. */
export function useLaterVersion(sequence: DocumentSequence, stale: boolean, read: () => Promise<LastChange>): {
  later: LastChange | null | undefined; known: LastChange | null; askLater: () => void;
} {
  const [later, setLater] = useState<LastChange | null | undefined>(undefined);
  const [known, setKnown] = useState<LastChange | null>(null);
  const asked = useRef(0);
  const askLater = useCallback(() => {
    if (sequence.accessLost || sequence.disposed) return;
    const question = ++asked.current;
    const last = () => question === asked.current && !sequence.disposed;
    read().then(
      (facts) => {
        if (!last()) return;
        setLater(facts);
        setKnown(facts);
      },
      () => { if (last()) setLater(null); },
    );
  }, [read, sequence]);
  useEffect(() => { if (stale) askLater(); }, [askLater, stale]);
  return { later, known, askLater };
}
