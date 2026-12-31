"use client";

import { useState } from "react";
import type { LayerField } from "@/lib/layer-fields";

/**
 * What a filter's own field is. The choices of a layer are taken back while a
 * change of it is saved and read anew after it, but the field of a filter that
 * stands there is still what it was: its sign stays, and so does the way its
 * numbers are written.
 */
export function useKnownFields(layerId: string, fields: LayerField[]): (name: string) => LayerField | undefined {
  const [last, setLast] = useState({ layerId, fields });
  if (last.layerId !== layerId || (fields.length > 0 && last.fields !== fields)) setLast({ layerId, fields });
  const known = fields.length > 0 || last.layerId !== layerId ? fields : last.fields;
  return (name) => known.find((field) => field.name === name);
}
