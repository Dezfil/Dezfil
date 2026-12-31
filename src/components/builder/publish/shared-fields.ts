"use client";

import { useContext, useState } from "react";
import { readApiError, readApiFailure } from "../../api";
import { DocumentEditorContext, useEditorWrite } from "../../document-editor-context";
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

/** The list with one field ticked or not. It is made of the raw one, or of the
 * automatic set at the first tick out of it. Membership is the author's: a
 * listed field the style currently requires stays listed. */
function withTick(layer: LayerFieldsStatement, { field, on }: { field: string; on: boolean }): string[] {
  const others = (layer.list ?? (layer.fields ?? []).map((each) => each.name)).filter((name) => on || name !== field);
  return on && !others.includes(field) ? [...others, field] : others;
}

/**
 * Stores which fields a layer shares, and keeps why a change was not stored.
 * Where the answer got lost the server is asked what it has, since the change
 * may have arrived all the same. `onStored` reads everything anew, also when
 * nobody knows.
 *
 * One tick changes one field. Where the map was changed before the tick's
 * turn came, by the assistant say, it is made on the list as it is by then:
 * the one on screen could bring back a field that was just taken out.
 */
export function useFieldsSave(mapId: string, published: boolean, onStored: () => void) {
  const write = useEditorWrite();
  const accepted = useContext(DocumentEditorContext)?.sequence.accepted;
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState<UnsavedFields[]>([]);

  /** Why it was not stored; null once it is. */
  const send = async (layer: LayerFieldsStatement, tick: { field: string; on: boolean } | null): Promise<string | null> => {
    const { layerId } = layer, shownAt = accepted?.();
    let publishedFields = tick && withTick(layer, tick), asked = false;
    const response = await write(`/api/layers/${layerId}`, async () => {
      if (tick && accepted?.() !== shownAt) {
        const read = (await readSharedFields(mapId, published)).find((each) => each.layerId === layerId);
        if (!read || read.error !== undefined || read.list === undefined) throw new Error("The list is not known.");
        publishedFields = withTick(read, tick);
      }
      asked = true;
      return { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ publishedFields }) };
    }).catch(() => null);
    if (!asked) { onStored(); return FIELDS_NOT_SAVED; }
    if (response && !response.ok) {
      const { message, unread } = await readApiFailure(response);
      if (!answerLost(response.status, unread)) return message;
    }
    if (!response?.ok) {
      const read = await readSharedFields(mapId, published).catch(() => null);
      const stored = read?.find((layer) => layer.layerId === layerId);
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
    /** One field ticked or not, or none for the way back to the automatic set. */
    save: async (layer: LayerFieldsStatement, tick: { field: string; on: boolean } | null) => {
      const { layerId } = layer, field = tick?.field ?? null;
      setBusy(true);
      // What failed at another tick is still not saved. The way back to the
      // automatic set is about all ticks of its layer.
      setUnsaved((notes) => notes.filter((one) => one.layerId !== layerId || (field !== null && one.field !== field)));
      try {
        const message = await send(layer, tick);
        if (message !== null) setUnsaved((notes) => [...notes, { layerId, field, message }]);
      } finally {
        setBusy(false);
      }
    },
  };
}
