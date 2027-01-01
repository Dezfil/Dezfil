"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { BasemapStyle } from "@/lib/basemap";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { isUntitled } from "@/lib/map-name";
import { MapPreview } from "../map-preview/MapPreview";
import { PreviewDoorProvider, usePreviewDoor, type PreviewDoor } from "../map-preview/preview-door";
import { notStored } from "./not-stored";
import { DraftChoicesProvider, useDraft } from "./publish/draft-choices";
import { UndrawnLayers } from "./publish/undrawn";
import type { LayerRenderData } from "./render-data";
import { AcceptedMapProvider, NotStoredProvider, SentMapProvider, UnsavedMapProvider, type UnsavedOnMap } from "./unsaved/marks";
import type { useBuilderMutations } from "./use-builder-mutations";

interface Built {
  map: MapWithLayers;
  mutations: ReturnType<typeof useBuilderMutations>;
  basemapUrl: string | null;
  basemaps: BasemapStyle[];
}

const NO_RENDERS: Record<string, LayerRenderData> = {};

/** The builder with a preview of its map to hand: the way in for what stands
 * in it, what a draft of it would be published with and without, and the
 * preview over it once it is open. */
export function BuilderPreview({ unsaved, written = null, renders = NO_RENDERS, children, ...built }: Built & {
  unsaved: UnsavedOnMap;
  /** What is typed for the widgets and not saved. */
  written?: readonly MapWidget[] | null;
  /** What came of drawing each layer. */
  renders?: Record<string, LayerRenderData>;
  children: ReactNode;
}) {
  const door = usePreviewDoor(built.map.id);
  const { map: held, mutations: { savedMap: saved, legendLive: typed, failures } } = built, listed = unsaved.changes;
  const left = useMemo(() => notStored({ listed, saved, held, typed, open: written, failures }), [listed, saved, held, typed, written, failures]);
  return (
    <AcceptedMapProvider value={built.mutations.acceptedMap}>
      <SentMapProvider value={built.mutations.sentMap}>
        <UnsavedMapProvider value={unsaved}>
          <PreviewDoorProvider value={door}>
            <DraftChoicesProvider map={built.map}>
              <NotStoredProvider value={left}><UndrawnLayers renders={renders}>{children}</UndrawnLayers></NotStoredProvider>
              {door.open && <OpenPreview {...built} unsaved={left} door={door} />}
            </DraftChoicesProvider>
          </PreviewDoorProvider>
        </UnsavedMapProvider>
      </SentMapProvider>
    </AcceptedMapProvider>
  );
}

function OpenPreview({ map, mutations, basemapUrl, basemaps, unsaved, door }: Built & { unsaved: boolean; door: PreviewDoor }) {
  const { choices, known, trouble } = useDraft(map);
  const { sequence, stale, pendingSaves } = mutations;
  // The preview shows what is stored, so a save on its way goes first: the
  // ones that wait their turn, and then whatever is still in the air.
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let live = true;
    void sequence.idle().then(() => { if (live) setIdle(true); });
    return () => { live = false; };
  }, [sequence]);
  // The page is shown with one set of choices, so it waits for them.
  if (!known && !trouble) return null;
  return (
    <MapPreview
      mapId={map.id}
      name={map.name}
      typedName={isUntitled(map.name) ? door.typedName.trim() || null : null}
      choices={choices}
      ready={idle && (stale || pendingSaves === 0)}
      unsaved={unsaved}
      from={door.from}
      basemapUrl={basemapUrl}
      basemaps={basemaps}
      onBack={door.back}
    />
  );
}
