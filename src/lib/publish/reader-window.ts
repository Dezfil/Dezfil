import { ApiError, EvaluationCancelled, isSqlFailure } from "@/lib/api/errors";
import { baseFields } from "@/lib/layer-service";
import type { Layer } from "@/lib/metadata/maps";
import type { DatasetScope } from "@/lib/query/access";
import type { MapTimeline } from "@/lib/timeline";
import { NULL_TIME_MS, timeToMs } from "@/lib/time";
import { isAggregated, isTimeBound, type LayerFilter } from "@/lib/viz";

/**
 * A reader's own window on a map's docked timeline, on its published page and
 * for whoever opens the map signed in. The request carries its two ends and
 * nothing else: the layer and the field are the map's, so a window can never
 * become a way to ask about a column the page does not show.
 */

type TimeFilter = Extract<LayerFilter, { kind: "timerange" }>;
export type ReaderWindow = Pick<TimeFilter, "min" | "max">;

/** The layer and the stored window a map's timeline moves, or null where there
 * is none: no dock, a layer that is gone or drawn as cells, or a window taken
 * off since docking. */
function movableWindow(timeline: MapTimeline | null, layers: Layer[]): { layer: Layer; filter: TimeFilter } | null {
  const layer = timeline && layers.find((l) => l.id === timeline.layerId);
  if (!layer || isAggregated(layer.viz)) return null;
  const filter = layer.filters.find((f): f is TimeFilter => f.kind === "timerange" && f.field === timeline.field);
  return filter ? { layer, filter } : null;
}

/** The same on the map's published page, where a hidden layer has none: its
 * timeline would scrub data no reader can see. */
export function dockedWindow(timeline: MapTimeline | null, layers: Layer[]): ReturnType<typeof movableWindow> {
  const docked = movableWindow(timeline, layers);
  return docked?.layer.visible ? docked : null;
}

/** A bound as an instant; null for one that names no moment there is, such as
 * the 31st of February, which the parser would roll into March. */
function instant(bound: unknown): number | null {
  if (!isTimeBound(bound)) return null;
  const named = bound.slice(0, 19).replace(" ", "T");
  const ms = timeToMs(named);
  return ms !== NULL_TIME_MS && new Date(ms).toISOString().startsWith(named) ? timeToMs(bound) : null;
}

/** The request's window, checked as a stored time filter is and for its order;
 * null where the request carries none. */
export function readerWindow(value: unknown): ReaderWindow | null {
  if (value === undefined || value === null) return null;
  const { min, max } = value as { min?: unknown; max?: unknown };
  const [from, to] = [min, max].map((bound) => (bound === null ? null : instant(bound)));
  const sound = (min === null || from !== null) && (max === null || to !== null);
  if (!sound || (from !== null && to !== null && from > to)) {
    throw new ApiError(
      "invalid_request",
      "timeline must be { min, max }: ISO-8601 times such as " +
        "2024-03-01T08:30:00, or null for an open end, with min no later than max.",
      400,
    );
  }
  return { min: min as string | null, max: max as string | null };
}

/** A map as its signed-in reader opens it: the strip stands over a hidden
 * layer too, whose cards are counted there. */
export function underSignedInWindow(
  scope: DatasetScope, map: { timeline: MapTimeline | null; layers: Layer[] }, window: ReaderWindow | null, signal?: AbortSignal,
): Promise<Layer[]> {
  return underReaderWindow(scope, map.timeline, map.layers, window, signal, movableWindow);
}

/**
 * The layers with the reader's window in the place of the one the author
 * stored. Like a hidden widget's selection, a window on a page without a
 * timeline does nothing. That takes in a field that no longer holds a time:
 * a bound compared with one would hand reader input to a failing cast.
 */
export async function underReaderWindow(
  scope: DatasetScope,
  timeline: MapTimeline | null,
  layers: Layer[],
  window: ReaderWindow | null,
  signal?: AbortSignal,
  docks: typeof dockedWindow = dockedWindow,
): Promise<Layer[]> {
  const docked = window && docks(timeline, layers);
  if (!docked) return layers;
  const { layer, filter } = docked;
  try {
    const fields = await baseFields(scope, layer, signal);
    if (fields.find((f) => f.name === filter.field)?.kind !== "time") return layers;
  } catch (error) {
    // A bound's outcome is the request's. A query that is broken already
    // shows on its cards, window or not.
    if (error instanceof EvaluationCancelled || (error instanceof ApiError && !isSqlFailure(error))) throw error;
    return layers;
  }
  const filters = layer.filters.map((f) => (f === filter ? { ...filter, ...window } : f));
  return layers.map((l) => (l === layer ? { ...layer, filters } : l));
}
