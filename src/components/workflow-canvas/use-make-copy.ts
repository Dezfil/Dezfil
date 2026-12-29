"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { readApiFailure } from "../api";

const UNANSWERED = "The server did not answer. Check your connection, then try again.";

/** Makes the person's own copy of a workflow, as the list's Duplicate does,
 * and opens it. */
export function useMakeCopy(id: string): { copy: () => Promise<void>; busy: boolean; failure: string | null; dismiss: () => void } {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const copy = useCallback(async () => {
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/recipes/${id}/duplicate`, { method: "POST" });
      if (!response.ok) {
        setFailure((await readApiFailure(response)).message);
        setBusy(false);
        return;
      }
      const { recipe } = await response.json() as { recipe: { id: string } };
      // Still busy: a second press on the way out would make a second copy.
      router.push(`/workflows/${encodeURIComponent(recipe.id)}`);
    } catch {
      setFailure(UNANSWERED);
      setBusy(false);
    }
  }, [id, router]);
  return { copy, busy, failure, dismiss: useCallback(() => setFailure(null), []) };
}
