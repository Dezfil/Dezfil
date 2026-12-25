import type { AccountScope } from "@/lib/auth/scope";
import { resourceAbsent } from "@/lib/auth/owned-resource";
import { mapWithLayers } from "./map-access";
import { computeWidgetValues } from "./widget-service";
import { underSignedInWindow, type ReaderWindow } from "./publish/reader-window";
import type { MapWidget, WidgetSelection } from "./widgets";

/** Resolve authored widgets through their owned parent; publications use their token projection.
 * `window` is where the reader left the map's timeline, in place of the stored one. */
export async function privateWidgetValues(scope: AccountScope, mapId: string,
  selections: WidgetSelection[], draft?: MapWidget, signal?: AbortSignal, window: ReaderWindow | null = null) {
  const map = mapWithLayers(scope, mapId);
  if (draft?.layerId != null && !map.layers.some(layer => layer.id === draft.layerId)) throw resourceAbsent();
  return computeWidgetValues(scope, map, await underSignedInWindow(scope, map, window, signal), selections, draft, signal);
}
