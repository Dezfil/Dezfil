import { ApiError } from "@/lib/api/errors";
import { reachableDatasetIds } from "@/lib/auth/reach";
import type { AccountScope } from "@/lib/auth/scope";
import { mapWithLayers, ownsMap, requireMap } from "@/lib/map-access";
import { metadataDb } from "@/lib/metadata/db";
import { getPublishedTheme, getViewerControls, listLayers, type PublishedTheme } from "@/lib/metadata/maps";
import { previewEvaluation } from "@/lib/query/context";
import { DatasetUnavailable } from "@/lib/query/engine-message";
import { isTemplateDocumentId } from "@/lib/templates/ids";
import { privateTileAccess } from "@/lib/tiles/access";
import { assembleView, type PublishedView, type StoredPublication } from "./publish-service";
import type { ReaderMap } from "./reader-requests";

/**
 * A map as its published page would show it, for somebody signed in who
 * reaches the map: before it is public, or beside a page that is.
 *
 * It is the published page's own assembly over the map as stored, with two
 * differences. The person who looks is the one who is asked: every read is
 * checked for them, and what they may not read is missing, whatever the map's
 * owner may. And it is made for this one request. It is never kept, takes no
 * part in the answers kept for published links and has no tag, and it names
 * no publication, not even the one the map has.
 */
export interface MapPreview extends PublishedView {
  /** The visible layers that are missing here because their data is not
   * available to the person who looks. Readers get the map in its owner's
   * reach, so they may see them. Empty for the owner. */
  unavailableLayers: string[];
}

/** The mode a draft is looked at in, as publishing takes it. */
export function parsePreviewTheme(value: string | null): PublishedTheme | null {
  if (value === null || value === "light" || value === "dark") return value;
  throw new ApiError("invalid_request", `The "theme" parameter accepts "light" or "dark".`, 400);
}

interface Standing extends StoredPublication {
  /** Whether what the person may read is what the map's readers get. */
  readersReach: boolean;
  /** What the preview is made from, to tell whether it moved meanwhile. */
  revision: string;
}

/** Every dataset this person may read now. */
const reach = (scope: AccountScope): string => JSON.stringify([...reachableDatasetIds(scope)].sort());

/** The map as this person reaches it now, with its publication's settings: the
 * stored ones, or for a draft those that publishing it now would store. */
function standing(scope: AccountScope, id: string, theme: PublishedTheme | null): Standing {
  if (isTemplateDocumentId(id)) {
    const { layers, ...map } = mapWithLayers(scope, id);
    return { map, layers, publishedTheme: theme, viewerControls: null, readersReach: true, revision: map.editRevision };
  }
  return metadataDb().transaction(() => {
    const map = requireMap(scope, id), layers = listLayers(id), live = map.publishToken !== null;
    const publishedTheme = live ? getPublishedTheme(id) : theme;
    const viewerControls = live ? getViewerControls(id) : null;
    const revision = JSON.stringify([map, layers, publishedTheme, viewerControls, reach(scope)]);
    return { map, layers, publishedTheme, viewerControls, readersReach: ownsMap(scope, id), revision };
  })();
}

/** Assembles the preview, and again where the map or what the person may read
 * changed while it was drawn. Somebody who no longer reaches the map by then
 * is refused, whatever was drawn. */
export async function previewMap(scope: AccountScope, id: string, theme: PublishedTheme | null, signal?: AbortSignal): Promise<MapPreview> {
  for (;;) {
    const { readersReach, revision, ...stored } = standing(scope, id, theme);
    const missing = new Set<string>();
    const view = await assembleView({
      scope: previewEvaluation(scope, id),
      token: null,
      tileAccess: (layerId) => privateTileAccess(scope, layerId),
      refused: (layerId, error) => { if (!readersReach && error instanceof DatasetUnavailable) missing.add(layerId); },
    }, stored, () => {}, signal);
    if (standing(scope, id, theme).revision !== revision) continue;
    return { ...view, unavailableLayers: view.layers.map((layer) => layer.id).filter((layerId) => missing.has(layerId)) };
  }
}

/** Whether a signed-in read asks for what a preview's page may show, with
 * `preview` in its body, rather than for what the builder works with. */
export function asksPreview(body: Record<string, unknown>): boolean {
  const { preview = false } = body;
  if (typeof preview === "boolean") return preview;
  throw new ApiError("invalid_request", `The "preview" field accepts true or false.`, 400);
}

/** The map for what a preview's page asks next, checked for the person again
 * by each request, before it reads and after. */
export function previewReader(scope: AccountScope, id: string): ReaderMap {
  const { map, layers } = standing(scope, id, null);
  return { map, layers, scope: previewEvaluation(scope, id), confirm: () => { requireMap(scope, id); } };
}

/** An answer to what a preview's page asks next, asked for again where what
 * the person may read changed while it was made: no number, drawing or extent
 * goes out that was read from data taken from them meanwhile. */
export async function withinReach<T>(scope: AccountScope, ask: () => Promise<T>): Promise<T> {
  for (;;) {
    const before = reach(scope), answer = await ask();
    if (reach(scope) === before) return answer;
  }
}
