"use client";

import { useEffect, useState } from "react";
import { useAcceptedRevision } from "../../document-editor-context";
import type { Draft } from "./draft-choices";
import type { ReaderChoices } from "./reader-options";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { ReaderOptions } from "./ReaderOptions";

/**
 * What readers can do with the owner's map and which mode it opens in, before
 * it is public and after, the one way for both: each pick is stored by
 * itself, a refused one says so and can be sent again, and where the map or
 * its choices moved on the panel reads them anew. On a published map a change
 * updates the live link in place: no republish, no new token.
 */
export function OwnersChoices({ draft, live, locked, why }: {
  draft: Draft;
  /** The map is published, so a change reaches people who have it open. */
  live: boolean;
  /** Shown, not changed: held by the instance's rule on who may publish, or
   * on their way out with the map. */
  locked: boolean;
  why?: string | null;
}) {
  // Each time the panel opens, another window may have saved others since;
  // and whatever changed the map meanwhile, here or by the assistant, may
  // have changed them too.
  const { look, closes, readAt, trouble } = draft;
  const accepted = useAcceptedRevision();
  useEffect(() => { look(); return closes; }, [look, closes]);
  useEffect(() => { if (readAt && accepted && readAt !== accepted) look(); }, [readAt, accepted, look]);
  return (
    <>
      {trouble && (
        <ErrorNote message={trouble.words} onRetry={trouble.about === "others" || (why && trouble.about === "save") ? undefined : () => { draft.tell({ note: null }); draft.again(); }} onDismiss={draft.dismiss} />
      )}
      {draft.read && <ReaderOptions live={live} value={draft.choices} locked={locked} why={why} onChange={draft.pick} />}
    </>
  );
}

/** The same of somebody else's published map: shown, and its owner's alone to
 * change. */
export function OthersChoices({ mapId, publishedAt, why }: {
  mapId: string;
  /** Changes when the map is published anew: it is read again then. */
  publishedAt: string | null;
  why: string;
}) {
  const [state, setState] = useState<ReaderChoices | null>(null);
  const accepted = useAcceptedRevision();
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/maps/${mapId}/publish`);
        if (!response.ok || response.status === 204) return;
        const data = (await response.json()) as ReaderChoices;
        if (!cancelled) setState(data);
      } catch {
        // A settings read that fails leaves the section absent rather
        // than showing controls whose state we cannot vouch for.
      }
    })();
    return () => { cancelled = true; };
  }, [mapId, publishedAt, accepted]);
  return state && <ReaderOptions live value={state} locked why={why} onChange={() => {}} />;
}
