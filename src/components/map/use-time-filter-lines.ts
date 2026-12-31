"use client";

import { useEffect, useState } from "react";
import { timeFilterLines, unreadTypes, type TimeFilterLine } from "@/lib/closed-timeline";
import type { LayerFieldsResult } from "@/lib/layer-fields";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";

const NO_MAP = { layers: [], timeline: null };
const queryOf = (layer: Layer) => `${layer.id}\n${layer.sql}`;

/**
 * The lines for a map's closed timelines; none without a map. An end stored
 * at midnight closes the day of a pure date and cuts off the day of a time, so
 * for such a line alone the types of its layer's columns are read.
 */
export function useTimeFilterLines(map: Pick<MapWithLayers, "layers" | "timeline"> | null): TimeFilterLine[] {
  const [types, setTypes] = useState<Readonly<Record<string, Readonly<Record<string, string>>>>>({});
  const next = unreadTypes(timeFilterLines(map ?? NO_MAP)).find((layer) => !types[queryOf(layer)]);
  const id = next?.id, query = next && queryOf(next);
  useEffect(() => {
    if (!id || !query) return;
    let cancelled = false;
    const keep = (read: Record<string, string>) => { if (!cancelled) setTypes((held) => ({ ...held, [query]: read })); };
    void fetch(`/api/layers/${id}/fields`)
      .then((response) => (response.ok ? (response.json() as Promise<LayerFieldsResult>) : null))
      .then((fields) => keep(Object.fromEntries((fields?.filterable ?? []).map(({ name, type }) => [name, type]))))
      // Types that cannot be read leave the bound as it is stored.
      .catch(() => keep({}));
    return () => { cancelled = true; };
  }, [id, query]);
  return timeFilterLines(map ?? NO_MAP, (layer, field) => types[queryOf(layer)]?.[field]);
}
