"use client";

import { useCallback, useEffect, useState } from "react";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import type { LastChange } from "../sharing/LastChanged";
import type { WorkflowDocument } from "./workflow-document";
import { fetchWorkflow } from "./workflow-read";

/** Who saved the newer version a save was refused for: a refusal names
 * nobody, so the workflow is asked. Undefined until that has answered, null
 * when it could not. What the page holds is not touched. */
export function useLaterVersion(document: WorkflowDocument, stale: boolean): { later: LastChange | null | undefined; askLater: () => void } {
  const [later, setLater] = useState<LastChange | null | undefined>(undefined);
  const askLater = useCallback(() => {
    if (document.accessLost || document.disposed) return;
    fetchWorkflow(document.id).then(
      (recipe) => { if (!document.disposed) setLater(acceptedDocumentFacts(recipe) as LastChange); },
      () => { if (!document.disposed) setLater((known) => known ?? null); },
    );
  }, [document]);
  useEffect(() => { if (stale) askLater(); }, [askLater, stale]);
  return { later, askLater };
}
