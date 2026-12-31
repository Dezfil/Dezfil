"use client";

import { useEffect, useRef, useState } from "react";
import { readApiError } from "../../api";
import { useEditorRequest } from "../../document-editor-context";
import type { Picked, ReaderChoices } from "./reader-options";
import { ReaderOptions } from "./ReaderOptions";

/**
 * What readers can do with a published map, and which mode it opens in.
 * Both are publication state, so a change updates the live link in place: no
 * republish, no new token.
 */
export function ReaderControls({
  mapId,
  publishedAt,
  locked,
  why,
  onError,
}: {
  mapId: string;
  /** Changes when the map is published anew — refetches then. */
  publishedAt: string | null;
  /** Not this person's to change, by the instance's rule on who may publish
   * or because the map is somebody else's: shown, not changed. */
  locked: boolean;
  why?: string | null;
  onError?: (message: string) => void;
}) {
  const request = useEditorRequest();
  const [state, setState] = useState<ReaderChoices | null>(null);
  const [busy, setBusy] = useState(false);
  // Publication writes are ordered, one at a time (the discipline). Each
  // one sends the whole setting, so two in flight can land in either
  // order and an older payload can undo a newer choice — and a write that
  // overtakes an Unpublish would republish the map under a fresh token.
  // The queue makes the last click the last write; the controls disable
  // while it drains, so the author never gets ahead of the record.
  const queue = useRef<Promise<void>>(Promise.resolve());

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
    return () => {
      cancelled = true;
    };
  }, [mapId, publishedAt]);

  if (!state) return null;

  const change = ({ theme, viewerControls }: Picked) => {
    // A publish call reads a control it does not name as on.
    const stated: Partial<ReaderChoices> = theme ? { theme } : { viewerControls: { ...state.viewerControls, ...viewerControls } };
    setState({ ...state, ...stated });
    setBusy(true);
    queue.current = queue.current.then(async () => {
      try {
        const response = await request(`/api/maps/${mapId}/publish`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(stated),
        });
        if (!response.ok) {
          // Reconcile to what the author had before this write, not to a
          // captured older image: the queue means nothing else moved.
          setState(state);
          onError?.(await readApiError(response));
        }
      } catch {
        setState(state);
        onError?.("The published map could not be updated.");
      } finally {
        setBusy(false);
      }
    });
  };

  return <ReaderOptions live value={state} locked={busy || locked} why={why} onChange={change} />;
}
