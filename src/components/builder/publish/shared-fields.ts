"use client";

import { useState } from "react";
import { readApiError, readApiFailure } from "../../api";
import { useEditorRequest } from "../../document-editor-context";
import { FIELDS_NOT_KNOWN, FIELDS_NOT_SAVED, fieldsUnread } from "./fields-words";
import { answerLost } from "./publish-ends";

/** What one layer shares with a map's readers, as the server states it. */
export interface LayerFieldsStatement {
  layerId: string;
  name: string;
  hidden?: boolean;
  /** Why readers will not see it, where that is known. What is not available
   * is so to whoever asks. */
  unseen?: "hidden" | "unavailable" | "failed";
  mode?: "derived" | "list";
  fields?: { name: string; required: boolean }[];
  available?: string[];
  /** The author's raw explicit list; edits write against this, never
   * against the effective set, so a listed-and-currently-required field
   * survives unrelated toggles. */
  list?: string[] | null;
  error?: string;
}

export async function readSharedFields(mapId: string, published: boolean): Promise<LayerFieldsStatement[]> {
  let response: Response;
  try {
    response = await fetch(`/api/maps/${mapId}/published-fields`);
  } catch {
    // The voice rule (R10): a user sentence, not the engine's.
    throw new Error(fieldsUnread(published));
  }
  if (!response.ok) throw new Error(await readApiError(response));
  return ((await response.json()) as { layers: LayerFieldsStatement[] }).layers;
}

/** A change that was not saved, and at which tick it was made: a field's, or
 * none for the way back to the automatic set. */
export interface UnsavedFields {
  layerId: string;
  field: string | null;
  message: string;
}

const same = (a: string[] | null, b: string[] | null): boolean =>
  JSON.stringify(a ? [...a].sort() : null) === JSON.stringify(b ? [...b].sort() : null);

/**
 * Stores which fields a layer shares, and keeps why a change was not stored.
 * Where the answer got lost the server is asked what it has, since the change
 * may have arrived all the same. `onStored` reads everything anew, also when
 * nobody knows.
 */
export function useFieldsSave(mapId: string, published: boolean, onStored: () => void) {
  const request = useEditorRequest();
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState<UnsavedFields[]>([]);

  /** Why it was not stored; null once it is. */
  const send = async (layerId: string, publishedFields: string[] | null): Promise<string | null> => {
    const response = await request(`/api/layers/${layerId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publishedFields }),
    }).catch(() => null);
    if (response && !response.ok) {
      const { message, unread } = await readApiFailure(response);
      if (!answerLost(response.status, unread)) return message;
    }
    if (!response?.ok) {
      const now = await readSharedFields(mapId, published).catch(() => null);
      const stored = now?.find((layer) => layer.layerId === layerId);
      onStored();
      // A layer that could not be read says nothing of its list, which is not
      // the same as having none.
      if (!stored || stored.error !== undefined || stored.list === undefined) return FIELDS_NOT_KNOWN;
      return same(stored.list, publishedFields) ? null : FIELDS_NOT_SAVED;
    }
    onStored();
    return null;
  };

  return {
    busy,
    unsaved,
    dismiss: (note: UnsavedFields) => setUnsaved((notes) => notes.filter((one) => one !== note)),
    save: async (layerId: string, field: string | null, publishedFields: string[] | null) => {
      setBusy(true);
      // What failed at another tick is still not saved. The way back to the
      // automatic set is about all ticks of its layer.
      setUnsaved((notes) => notes.filter((one) => one.layerId !== layerId || (field !== null && one.field !== field)));
      try {
        const message = await send(layerId, publishedFields);
        if (message !== null) setUnsaved((notes) => [...notes, { layerId, field, message }]);
      } finally {
        setBusy(false);
      }
    },
  };
}
