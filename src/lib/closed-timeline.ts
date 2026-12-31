import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { columnWords } from "@/lib/style/field-name";
import { timeToMs } from "@/lib/time";
import { boundInWords } from "@/lib/time-bound";
import { isAggregated, type LayerFilter } from "@/lib/viz";

/**
 * What a time filter leaves on the map while no timeline stands for it. The
 * window belongs to the layer's filter, so closing the timeline changes
 * nothing that is drawn, and the map would look as if it held all dates. Read
 * from the filters alone, the line for it says the same after a reload, an
 * Undo or a change over the API.
 */
export interface TimeFilterLine {
  layer: Layer;
  field: string;
  /** The dates that show: "dates from 14 Feb 2025 to 3 Mar 2025". */
  dates: string;
  /** Whether the timeline can hold it: cells have no features to play. */
  opens: boolean;
}

type TimeFilter = Extract<LayerFilter, { kind: "timerange" }>;
const HOUR = 3_600_000;

/** One line for each shown layer and time filter that holds dates back,
 * except for the one the open timeline stands for. */
export function timeFilterLines({ layers, timeline }: Pick<MapWithLayers, "layers" | "timeline">): TimeFilterLine[] {
  return layers.filter((layer) => layer.visible).flatMap((layer) => {
    const times = layer.filters.filter((filter): filter is TimeFilter => filter.kind === "timerange");
    const opens = !isAggregated(layer.viz);
    return times
      .filter(({ field, min, max }) => (min !== null || max !== null) &&
        !(opens && timeline?.layerId === layer.id && timeline.field === field))
      .map((filter) => ({
        layer, field: filter.field, opens,
        dates: times.length > 1 ? `${datesOf(filter)} in ${columnWords(filter.field)}` : datesOf(filter),
      }));
  });
}

/** The layer's filters with all dates let through again. The filter stays, so
 * the timeline can come back to it, and no other filter is touched. */
export const allDates = ({ layer, field }: TimeFilterLine): LayerFilter[] =>
  layer.filters.map((filter) => (filter.kind === "timerange" && filter.field === field ? { ...filter, min: null, max: null } : filter));

function datesOf({ min, max }: TimeFilter): string {
  // The timeline stops at any second, which says something only where the
  // whole window is short.
  const short = min !== null && max !== null && timeToMs(max) - timeToMs(min) < HOUR;
  const words = (bound: string) => boundInWords(short ? bound : bound.replace(/([T ]\d{2}:\d{2}):.*$/, "$1:00"));
  if (min === null) return `dates until ${words(max!)}`;
  return `dates from ${words(min)}${max === null ? "" : ` to ${words(max)}`}`;
}
