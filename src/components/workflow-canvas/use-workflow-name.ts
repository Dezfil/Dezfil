"use client";

import { useCallback, useMemo, useState } from "react";
import { readApiFailure } from "../api";
import { storedName } from "./lost-save";
import type { SaveWords } from "./use-save-words";
import type { WorkflowDocument } from "./workflow-document";
import type { FailedRename } from "./workflow-states";

interface Tried { name: string; reason: string | null; again: boolean; trying: boolean }

/** The workflow's name as this page changed it. One that is still on its way
 * is `sending`. One that could not be saved is kept, to be sent again or
 * copied, while the header shows the name the server has. */
export function useWorkflowName(document: WorkflowDocument, words: Pick<SaveWords, "say" | "sayFor" | "hush">): {
  renamed: string | null;
  rename: (next: string) => Promise<void>;
  sending: string | null;
  tried: string | null;
  failed: FailedRename | null;
} {
  const { say, sayFor, hush } = words;
  const [renamed, setRenamed] = useState<string | null>(null);
  const [tried, setTried] = useState<Tried | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const rename = useCallback(async (name: string) => {
    setSending(name);
    setTried((now) => (now?.name === name ? { ...now, trying: true } : null));
    say({ owner: "rename", text: "Saving…", saving: true });
    const made = Date.now();
    const lost = (reason: string | null, again: boolean) => {
      hush("rename");
      setTried({ name, reason, again, trying: false });
    };
    try {
      const response = await document.enqueue(() => document.save(`/api/recipes/${document.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      }, made, () => storedName(document, name)));
      if (!response.ok) {
        // A server that failed may take the name the next time. One that
        // refused has something against it, and says what.
        const server = response.status >= 500;
        lost(server || document.stale ? null : (await readApiFailure(response)).message, server);
        return;
      }
      setRenamed(name);
      setTried(null);
      sayFor({ owner: "rename", text: "Saved" });
    } catch {
      lost(null, true);
    } finally {
      // A newer name can be on its way by now.
      setSending((now) => (now === name ? null : now));
    }
  }, [document, hush, say, sayFor]);
  const failed = useMemo(() => tried && {
    name: tried.name, reason: tried.reason, trying: tried.trying,
    retry: tried.again ? () => void rename(tried.name) : null,
    dismiss: () => setTried(null),
  }, [rename, tried]);
  return { renamed, rename, sending, tried: tried?.name ?? null, failed };
}
