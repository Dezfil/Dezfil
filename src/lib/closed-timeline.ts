import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { columnWords } from "@/lib/style/field-name";
import { timeToMs } from "@/lib/time";
import { boundInWords, endInWords, readsByColumn } from "@/lib/time-bound";
import { isAggregated, type LayerFilter } from "@/lib/viz";
import { holdsDaysOnly, wholeDays } from "@/lib/whole-days";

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
/** The type of a layer's column, where it has been read. */
export type ColumnType = (layer: Layer, field: string) => string | undefined;

/** One line for each shown layer and time filter that holds dates back,
 * except for the one the open timeline stands for. */
export function timeFilterLines({ layers, timeline }: Pick<MapWithLayers, "layers" | "timeline">, typeOf: ColumnType = () => undefined): TimeFilterLine[] {
  return layers.filter((layer) => layer.visible).flatMap((layer) => {
    const times = layer.filters.filter((filter): filter is TimeFilter => filter.kind === "timerange");
    const opens = !isAggregated(layer.viz);
    return times
      .filter(({ field, min, max }) => (min !== null || max !== null) &&
        !(opens && timeline?.layerId === layer.id && timeline.field === field))
      .map((filter) => ({
        layer, field: filter.field, opens,
        dates: datesOf(filter, typeOf(layer, filter.field)) + (times.length > 1 ? ` in ${columnWords(filter.field)}` : ""),
      }));
  });
}

/** The layers whose line can be written only with the types of their columns. */
export const unreadTypes = (lines: readonly TimeFilterLine[]): Layer[] =>
  [...new Set(lines.filter(({ layer, field }) => layer.filters.some((filter) =>
    filter.kind === "timerange" && filter.field === field && readsByColumn(filter.max))).map(({ layer }) => layer))];

/** The layer's filters with all dates let through again. The filter stays, so
 * the timeline can come back to it, and no other filter is touched. */
export const allDates = ({ layer, field }: TimeFilterLine): LayerFilter[] =>
  layer.filters.map((filter) => (filter.kind === "timerange" && filter.field === field ? { ...filter, min: null, max: null } : filter));

function datesOf(filter: TimeFilter, columnType: string | undefined): string {
  const { min, max } = wholeDays(filter, holdsDaysOnly(columnType));
  // The timeline stops at any second, which says something only where the
  // whole window is short.
  const short = min !== null && max !== null && timeToMs(max) - timeToMs(min) < HOUR;
  const minute = (bound: string) => (short ? bound : bound.replace(/([T ]\d{2}:\d{2}):.*$/, "$1:00"));
  const end = (bound: string) => {
    const words = endInWords(bound, columnType);
    return words.includes(":") ? endInWords(minute(bound), columnType) : words;
  };
  if (min === null) return `dates until ${end(max!)}`;
  return `dates from ${boundInWords(minute(min))}${max === null ? "" : ` to ${end(max)}`}`;
}
