"use client";

import { useEffect, useState } from "react";
import type { FieldStats } from "@/lib/layer-fields";
import type { Layer } from "@/lib/metadata/maps";
import { useStatsSource } from "../style-panel/use-stats-source";
import { useRowsChanged } from "./rows-changed";

const queryOf = (layer: Layer) => layer.sql;

/**
 * What the filters' controls stand on: each filtered field's extent,
 * distribution or values, over the layer's query without its filters. They are
 * asked for again when the query changes, once the server holds the new one,
 * and when its rows do. Until the new answer is there the controls keep the
 * old one, and `now` says that it is not to be counted by.
 */
export function useFieldStats(layer: Layer): {
  stats: (field: string) => FieldStats | undefined;
  /** Whether a field's statistics are those of the data the layer has now. */
  now: (field: string) => boolean;
  read: (field: string) => Promise<FieldStats | null>;
} {
  const { source, settled } = useStatsSource(layer, queryOf);
  const data = `${useRowsChanged(layer.id)}\n${source}`;
  const [held, setHeld] = useState<Record<string, { data: string; stats: FieldStats }>>({});
  const { id, filters } = layer;

  const ask = async (field: string): Promise<FieldStats | null> => {
    const response = await fetch(`/api/layers/${id}/fields/${encodeURIComponent(field)}`);
    return response.ok ? ((await response.json()) as FieldStats) : null;
  };
  const keep = (field: string, stats: FieldStats) => setHeld((prev) => ({ ...prev, [field]: { data, stats } }));

  useEffect(() => {
    if (!settled) return;
    let cancelled = false;
    (async () => {
      for (const { field } of filters) {
        if (held[field]?.data === data) continue;
        const stats = await ask(field);
        if (cancelled) return;
        // Kept, it runs this again for the next one.
        if (stats) return keep(field, stats);
      }
    })();
    return () => {
      cancelled = true;
    };
    // What asks and keeps is made anew with the layer and its data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, id, held, data, settled]);

  return {
    stats: (field) => held[field]?.stats,
    now: (field) => settled && held[field]?.data === data,
    read: async (field) => {
      const stats = await ask(field);
      if (stats) keep(field, stats);
      return stats;
    },
  };
}
