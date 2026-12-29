"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import type { LastChange } from "../sharing/LastChanged";
import type { WorkflowDocument } from "./workflow-document";
import { fetchWorkflow } from "./workflow-read";

/** Who saved the newer version a save was refused for: a refusal names
 * nobody, so the workflow is asked, once more when the person means to
 * reload. `later` is the answer to the last question: undefined before the
 * first has come, and null when the last got none, since somebody
 * else may have saved in between. `known` is the last answer there was. What
 * the page holds is not touched. */
export function useLaterVersion(document: WorkflowDocument, stale: boolean): {
  later: LastChange | null | undefined; known: LastChange | null; askLater: () => void;
} {
  const [later, setLater] = useState<LastChange | null | undefined>(undefined);
  const [known, setKnown] = useState<LastChange | null>(null);
  const asked = useRef(0);
  const askLater = useCallback(() => {
    if (document.accessLost || document.disposed) return;
    const question = ++asked.current;
    const last = () => question === asked.current && !document.disposed;
    fetchWorkflow(document.id).then(
      (recipe) => {
        if (!last()) return;
        const facts = acceptedDocumentFacts(recipe) as LastChange;
        setLater(facts);
        setKnown(facts);
      },
      () => { if (last()) setLater(null); },
    );
  }, [document]);
  useEffect(() => { if (stale) askLater(); }, [askLater, stale]);
  return { later, known, askLater };
}
