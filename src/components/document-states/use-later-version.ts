"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DocumentSequence } from "../document-sequence";
import type { LastChange } from "../sharing/LastChanged";
import type { Part } from "./halt";
import { saverOf } from "./saver";

/** The document is not there for this person. */
export class DocumentGone extends Error {}

/** Who changed the document last, and when. `without` is there where the part
 * asked about is not in it: who took that out, as far as the document's own
 * record says it, else null. */
export type DocumentAnswer = LastChange & { without?: LastChange | null };

/** What happened to the document a save was refused for. A refusal names
 * nobody, so the document is asked, once more when the person means to
 * reload: who saved the newer version, whether the part that was to be
 * changed is still in it, and whether it is there at all. `later` is the
 * answer to the last question: undefined before the first has come, and null
 * when the last got none, since somebody else may have saved in between.
 * `known` is the last answer there was. What the page holds is not touched.
 * `read` and `named` keep their identity between renders. */
export function useLaterVersion(sequence: DocumentSequence, stale: boolean, read: (part: Part | null) => Promise<DocumentAnswer>, { reader = null, named }: {
  /** The signed-in person's SQL name. */
  reader?: string | null;
  /** What this page calls a part of the document. */
  named?: (part: Part) => string | null;
} = {}): {
  later: LastChange | null | undefined; known: LastChange | null; askLater: () => void;
} {
  const [later, setLater] = useState<LastChange | null | undefined>(undefined);
  const [known, setKnown] = useState<LastChange | null>(null);
  const asked = useRef(0);
  const askLater = useCallback(() => {
    const why = sequence.halted;
    if (sequence.accessLost || sequence.disposed) return;
    const part = why?.kind === "changed" || why?.kind === "missing" ? why.part : null;
    const question = ++asked.current;
    const last = () => question === asked.current && !sequence.disposed;
    read(part).then(
      ({ without, ...facts }) => {
        if (!last()) return;
        if (part && without !== undefined) sequence.halt({ kind: "removed", part, name: named?.(part) ?? null, by: saverOf(without, null, reader) });
        setLater(facts);
        setKnown(facts);
      },
      (cause) => {
        if (!last()) return;
        if (cause instanceof DocumentGone) sequence.halt({ kind: "gone" });
        setLater(null);
      },
    );
  }, [named, read, reader, sequence]);
  useEffect(() => { if (stale) askLater(); }, [askLater, stale]);
  return { later, known, askLater };
}
