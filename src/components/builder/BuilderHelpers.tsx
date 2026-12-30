"use client";

import type { MapWithLayers } from "@/lib/metadata/maps";
import type { AssistantDoorProps } from "./assistant/AssistantDoor";
import { useWaitsHere } from "./assistant/waiting-dot";
import { BuilderAssistantPane, useBuilderAssistant } from "./assistant/BuilderAssistant";
import { builderFacts } from "./assistant/builder-context";
import { RecipeDrawerHost, useBuilderStage } from "./drawer/host";
import type { ToolsDoorState } from "./drawer/ToolsControl";
import { PhoneSheetContext } from "./phone/room-for-card";
import type { PhoneSheet } from "./phone/use-phone-sheet";
import type { LayerDataDownloadPort } from "./use-layer-data-downloads";

/**
 * The builder's helpers, composed out of `MapBuilder.tsx` (the
 * decomposition rule at the touch): Tools left of the stage and the
 * assistant right of it, the slot's rules between them, the two stage
 * edges the camera frames against, and the doors the header mounts. The
 * builder reads three things from here and should not need to know how
 * they relate: the edges for its camera padding, the doors' props for
 * its header, and the one component that mounts both helpers.
 */
export function useBuilderHelpers(mapId: string, selectedLayerId: string | null) {
  const { drawer, slot, stageEdges } = useBuilderStage();
  const assistant = useBuilderAssistant(mapId, selectedLayerId, slot);
  const waiting = useWaitsHere(mapId);
  const door: AssistantDoorProps = {
    open: slot.assistantVisible,
    waiting,
    triggerRef: assistant.toggleRef,
    triggerProps: assistant.triggerProps,
    onToggle: slot.toggleAssistant,
  };
  const tools: ToolsDoorState = { state: drawer, selectedLayerId, hidden: drawer.open && !slot.toolsVisible };
  return { drawer, slot, stageEdges, assistant, door, tools };
}

export function BuilderHelpers({
  helpers,
  sheet,
  map,
  selectedLayerId,
  onWorkspaceChange,
  onLayerMade,
  onMutate,
  layerDataDownloads,
}: {
  helpers: ReturnType<typeof useBuilderHelpers>;
  /** The card on a phone; null where the helpers stand beside the map. */
  sheet: PhoneSheet | null;
  map: MapWithLayers | null;
  selectedLayerId: string | null;
  /** A run changed the workspace: the builder reads it again. */
  onWorkspaceChange: () => void;
  /** A run created this layer, and the builder selects it. */
  onLayerMade: (layerId: string) => void;
  /** An assistant action changed the map: the builder reads it again. */
  onMutate: () => void;
  layerDataDownloads: LayerDataDownloadPort;
}) {
  const { drawer, slot, assistant, tools } = helpers;
  return (
    <>
      <RecipeDrawerHost
        state={drawer}
        map={map}
        selectedLayerId={selectedLayerId}
        onWorkspaceChange={onWorkspaceChange}
        onLayerMade={onLayerMade}
        overlay={slot.overlay}
        hidden={tools.hidden}
      />
      <PhoneSheetContext value={slot.assistantVisible ? sheet : null}>
        <BuilderAssistantPane
          assistant={assistant}
          overlay={slot.overlay}
          onMutate={onMutate}
          layerDataDownloads={layerDataDownloads}
          facts={builderFacts(map, selectedLayerId)}
        />
      </PhoneSheetContext>
    </>
  );
}
