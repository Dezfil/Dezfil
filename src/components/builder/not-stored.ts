import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import type { LegendLiveText } from "./LegendTab";
import type { FailureKey } from "./use-mutation-lane";
import { mapChanges } from "./unsaved/map-changes";
import { saysOverMap } from "./unsaved/says-over-map";

/**
 * Whether this page holds anything that the stored map has not, asked while
 * no save is on its way: changes left by a refused save, a save that failed
 * and still says so, legend text being typed, and a widget that stands open
 * half written.
 */
export function notStored({ saved, held, typed, open, failures }: {
  /** The map as the server last answered with it, once a save was refused;
   * null before, while the page shows what is stored. */
  saved: MapWithLayers | null;
  held: MapWithLayers;
  typed: Readonly<Record<string, LegendLiveText>>;
  open: MapWidget | null;
  failures: Partial<Record<FailureKey, string>>;
}): boolean {
  return Object.keys(failures).some(saysOverMap) || mapChanges({ saved: saved ?? held, held, typed, open }).length > 0;
}
