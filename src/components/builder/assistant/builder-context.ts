import type { AssistantContext } from "@/lib/assistant/context";
import type { PageFacts } from "./talking-about";

/** The builder page's assistant context: the map, the selected layer and
 * the resolved theme, so an automatic check renders the appearance the
 * person is looking at. */
export function builderContext(mapId: string, selectedLayerId: string | null, theme: "light" | "dark"): AssistantContext {
  return { page: "builder", mapId, selectedLayerId, appearance: theme };
}

/** The chips' facts: the loaded map's name and the selected layer's, the same
 * identities the context carries, and which layers there are. */
export function builderFacts(map: { name: string; layers: { id: string; name: string }[] } | null, selectedLayerId: string | null): PageFacts | undefined {
  return map ? { page: "builder", mapName: map.name, selectedLayerName: map.layers.find((layer) => layer.id === selectedLayerId)?.name ?? null,
    layerIds: map.layers.map((layer) => layer.id) } : undefined;
}
