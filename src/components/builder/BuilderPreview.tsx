"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { BasemapStyle } from "@/lib/basemap";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { MapPreview } from "../map-preview/MapPreview";
import { PreviewDoorProvider, usePreviewDoor, type PreviewDoor } from "../map-preview/preview-door";
import { useTheme } from "../theme";
import { notStored } from "./not-stored";
import { UnsavedMapProvider, type UnsavedOnMap } from "./unsaved/marks";
import type { useBuilderMutations } from "./use-builder-mutations";

interface Built {
  map: MapWithLayers;
  mutations: ReturnType<typeof useBuilderMutations>;
  basemapUrl: string | null;
  basemaps: BasemapStyle[];
}

/** The builder with a preview of its map to hand: the way in for what stands
 * in it, and the preview over it once it is open. */
export function BuilderPreview({ unsaved, children, ...built }: Built & { unsaved: UnsavedOnMap; children: ReactNode }) {
  const door = usePreviewDoor(built.map.id);
  // The open widget editor says what stands in it, to the preview as well.
  const [widget, setWidget] = useState<MapWidget | null>(null);
  const { onOpenWidget } = unsaved;
  const tell = useCallback((open: MapWidget | null) => { setWidget(open); onOpenWidget(open); }, [onOpenWidget]);
  const told = useMemo(() => ({ ...unsaved, onOpenWidget: tell }), [unsaved, tell]);
  return (
    <UnsavedMapProvider value={told}>
      <PreviewDoorProvider value={door}>
        {children}
        {door.open && <OpenPreview {...built} listed={unsaved.changes} widget={widget} door={door} />}
      </PreviewDoorProvider>
    </UnsavedMapProvider>
  );
}

function OpenPreview({ map, mutations, basemapUrl, basemaps, listed, widget, door }: Built & { listed: UnsavedOnMap["changes"]; widget: MapWidget | null; door: PreviewDoor }) {
  const { theme } = useTheme();
  const { sequence, stale, pendingSaves, savedMap, legendLive, failures } = mutations;
  // The preview shows what is stored, so a save on its way goes first: the
  // ones that wait their turn, and then whatever is still in the air.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let live = true;
    void sequence.idle().then(() => { if (live) setIdle(true); });
    return () => { live = false; };
  }, [sequence]);
  return (
    <MapPreview
      mapId={map.id}
      name={map.name}
      theme={theme}
      ready={idle && (stale || pendingSaves === 0)}
      unsaved={notStored({ listed, saved: savedMap, held: map, typed: legendLive, open: widget, failures })}
      from={door.from}
      basemapUrl={basemapUrl}
      basemaps={basemaps}
      onBack={door.back}
    />
  );
}
