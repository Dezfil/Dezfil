"use client";

import { useContext, useEffect, useState } from "react";
import type { Layer } from "@/lib/metadata/maps";
import type { LayerFieldsResult } from "@/lib/layer-service";
import { DocumentEditorContext } from "../../document-editor-context";

/** Field choices describe the saved query, so an optimistic query change
 * must settle before its fields can be read or offered to another edit. Once
 * the map takes no more changes nothing is offered to one: the choices stay to
 * be read, as they were or, for a layer opened since, as the server has them. */
export function useLayerFields(layer: Layer): LayerFieldsResult | null {
  const editor = useContext(DocumentEditorContext);
  const sequence = editor?.sequence;
  // A global queue barrier cannot identify which write produced this layer.
  // Keep the read tied to accepted state, including a return to a cached type.
  const accepted = editor?.settledLayer ? editor.settledLayer(layer.id) : layer;
  const key = JSON.stringify([layer.id, layer.sql, layer.viz.type]);
  // A refused query or type settles nothing by itself: the choices are the
  // stored layer's, which is what the next edit is saved to.
  const settled = accepted !== null && (editor?.keepsLayer?.(layer.id) || (accepted.sql === layer.sql && accepted.viz.type === layer.viz.type));
  const waits = sequence?.stale === true, [read, setRead] = useState<{ id: string; key: string; accepted: Layer | null; fields: LayerFieldsResult } | null>(null);
  const known = read?.id === layer.id, ready = waits ? !known : settled && !sequence?.disposed;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/layers/${layer.id}/fields`);
        if (!response.ok) return;
        const fields = await response.json() as LayerFieldsResult;
        if (!cancelled && (waits || !sequence?.stale) && !sequence?.disposed) setRead({ id: layer.id, key, accepted, fields });
      } catch {
        // Keep choices unavailable when their schema cannot be read.
      }
    })();
    return () => { cancelled = true; };
  }, [key, layer.id, accepted, ready, sequence, waits]);
  if (waits) return known ? read.fields : null;
  return ready && read?.key === key && read.accepted === accepted ? read.fields : null;
}
