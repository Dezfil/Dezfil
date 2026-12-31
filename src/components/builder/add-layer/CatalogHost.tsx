"use client";

import type { MapWithLayers } from "@/lib/metadata/maps";
import type { PersonLabel } from "../../sharing/people";
import type { KeptChanges } from "../builder-drafts";
import { useAcceptedLayer } from "../unsaved/marks";
import { whyRefused } from "../unsaved/refused-save";
import type { useLayerSourceCoordinator } from "../use-layer-source-coordinator";
import { AddLayerCatalogPortal } from "./AddLayerCatalogPortal";

/**
 * The builder's catalog mount (the decomposition rule): the
 * coordinator's handoffs, why a new SQL was refused, the map's
 * project — the import context and the filter's default scope — and the
 * map's SQL home and owner, by which the catalogue names datasets as the
 * map's SQL types them, assembled here so MapBuilder only states what it
 * holds.
 */
export function CatalogHost({
  sources,
  kept,
  map,
  projectId,
}: {
  sources: ReturnType<typeof useLayerSourceCoordinator>;
  /** What was refused and stands on the page, a new SQL among it. */
  kept: KeptChanges | null;
  map: MapWithLayers;
  projectId: string | null;
}) {
  // A map read carries its home's SQL name and its owner.
  const presence = map as { home?: string; owner?: PersonLabel };
  const { catalogRequest } = sources;
  // The window stays with the layer it was opened for, and hears what that
  // layer is called and which query it has, by whoever changed them.
  const layer = useAcceptedLayer(catalogRequest?.kind === "edit" ? catalogRequest.layerId : null);
  if (catalogRequest === null) return null;
  const refused = catalogRequest.kind === "edit" ? kept?.lanes.find((lane) => lane.layerId === catalogRequest.layerId) : undefined;
  return (
    <AddLayerCatalogPortal
      portalRoot={document.body}
      request={layer && catalogRequest.kind === "edit" ? { ...catalogRequest, layerName: layer.name, sql: layer.sql } : catalogRequest}
      onClose={sources.closeCatalog}
      onDismissedOutcome={sources.showNotice}
      createLayer={sources.createLayerInline}
      updateLayer={sources.updateCatalogLayerSql}
      updateFailure={refused ? whyRefused(refused.reason) : null}
      onTableImported={sources.onCatalogTableImported}
      onPostgisTableImported={sources.onPostgisTableImported}
      setPendingSkips={sources.setPendingSkips}
      uploadQueue={sources.uploadQueue}
      listingStamp={sources.catalogListingStamp}
      initialViewport={map.viewport}
      projectId={projectId}
      mapId={sources.mapId}
      layerNames={map.layers.map((layer) => layer.name)}
      mapHome={presence.home ?? null}
      mapOwner={presence.owner ?? null}
    />
  );
}
