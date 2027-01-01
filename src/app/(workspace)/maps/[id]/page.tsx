import { canReach } from "@/lib/auth/reach";
import { notFound } from "next/navigation";
import { MapBuilder } from "@/components/builder/MapBuilder";
import { MapReader } from "@/components/reader/MapReader";
import { LayerDownloadControlProvider } from "@/components/builder/LayerDownloadControlProvider";
import { QueryLimitProvider } from "@/components/builder/QueryLimitProvider";
import { deriveLayerDownloadPreparationTimeoutMs } from "@/components/builder/layer-download-control";
import {
  basemapChoices,
  basemapOverrideAttribution,
  basemapOverrideUrl,
  basemapUrl,
  drawingBasemaps,
} from "@/lib/basemap-offer";
import { limits } from "@/lib/limits";
import { requirePageScope } from "@/lib/auth/scope-page";
import { instanceDefaults } from "@/lib/settings/defaults";
import { ScreenDefaultsProvider } from "@/components/screen-defaults";
import { MapOpeningProvider } from "@/components/map-opening";
import { readMap } from "@/lib/map-access";
import { opensFramed, startingView } from "@/lib/map-opening";
import { operatorPage } from "@/lib/operator-links";
import { PreviewPageProvider } from "@/components/map-preview/preview-page";
import { viewsOnly } from "../../standing";

export default async function MapBuilderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ layer?: string }>;
}) {
  const scope = await requirePageScope();
  const { id } = await params;
  if (!canReach(scope, "map", id)) notFound();
  // Both the builder and the reader open at the saved view, or framed to
  // the data while the map has no view of its own (map-opening.ts).
  const { viewport } = readMap(scope, id);
  const framed = opensFramed(viewport, instanceDefaults());
  // Whoever may not change the map reads it (a Viewer, or anyone while its
  // owner is deactivated); everyone else who reaches it builds. The reader
  // opens nothing that takes one of the instance's defaults.
  if (viewsOnly(scope, "map", id)) {
    return (
      <MapOpeningProvider framed={framed}>
        <MapReader
          mapId={id}
          basemapUrl={basemapUrl()}
          basemapOverrideUrl={basemapOverrideUrl()}
          basemapOverrideAttribution={basemapOverrideAttribution()}
          basemaps={drawingBasemaps()}
        />
      </MapOpeningProvider>
    );
  }
  // The builder draws a map on any style the instance draws, and its
  // picker lists only the ones it offers: each style comes marked.
  // A promotion flow arrives with?layer=<id> so the landed layer opens
  // selected. Read server-side — a client-side URL sniff races the
  // router's history commit. It has just added that layer, so the builder
  // frames the data as it does after any added layer.
  const { layer } = await searchParams;
  // The builder's screens are handed the instance's defaults as this page
  // is served.
  return (
    <LayerDownloadControlProvider
      preparationTimeoutMs={deriveLayerDownloadPreparationTimeoutMs(
        limits.queryTimeoutMs,
      )}
    >
      <QueryLimitProvider ms={limits.queryTimeoutMs}>
        <ScreenDefaultsProvider defaults={instanceDefaults()}>
          <MapOpeningProvider framed={framed} view={viewport} landed={layer ?? null}>
            <PreviewPageProvider start={startingView(instanceDefaults())} operatorPage={operatorPage()}>
              <MapBuilder
                mapId={id}
                initialLayerId={layer ?? null}
                basemapUrl={basemapUrl()}
                basemapOverrideUrl={basemapOverrideUrl()}
                basemapOverrideAttribution={basemapOverrideAttribution()}
                basemaps={basemapChoices()}
              />
            </PreviewPageProvider>
          </MapOpeningProvider>
        </ScreenDefaultsProvider>
      </QueryLimitProvider>
    </LayerDownloadControlProvider>
  );
}
