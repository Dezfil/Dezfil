"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { readApiFailure } from "../api";
import { WAYS_BACK } from "./no-longer-available";
import type { DocumentNoun } from "./saver";

const UNANSWERED = "The server did not answer. Check your connection, then try again.";

/** Where a copy is made, how its answer names it, and where it opens. */
const ROADS: Record<DocumentNoun, { make: (id: string) => string; made: (body: unknown) => string; open: string }> = {
  map: { make: (id) => `/api/maps/${id}/duplicate`, made: (body) => (body as { id: string }).id, open: "/maps/" },
  workflow: { make: (id) => `/api/recipes/${id}/duplicate`, made: (body) => (body as { recipe: { id: string } }).recipe.id, open: "/workflows/" },
};

/** Makes the person's own copy of a map or a workflow, as its list's
 * Duplicate does, and opens it. */
export function useMakeCopy(noun: DocumentNoun, id: string): {
  copy: () => Promise<void>; busy: boolean; failure: string | null;
  /** The document is not there for this person any more: no try can help. */
  gone: boolean;
  /** To the list the document stood in. */
  leave: () => void; dismiss: () => void;
} {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const copy = useCallback(async () => {
    const { make, made, open } = ROADS[noun];
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch(make(id), { method: "POST" });
      if (!response.ok) {
        const { code, message } = await readApiFailure(response);
        setGone(response.status === 404 && code === "not_found");
        setFailure(message);
        setBusy(false);
        return;
      }
      // Still busy: a second press on the way out would make a second copy.
      router.push(`${open}${encodeURIComponent(made(await response.json()))}`);
    } catch {
      setFailure(UNANSWERED);
      setBusy(false);
    }
  }, [id, noun, router]);
  const leave = useCallback(() => router.push(WAYS_BACK[noun].href), [noun, router]);
  return { copy, busy, failure, gone, leave, dismiss: useCallback(() => setFailure(null), []) };
}
