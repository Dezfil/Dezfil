"use client";
import { useState, type ComponentType } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { readApiError } from "../api";
import { MapReopening } from "../map-opening";
import { UnsavedShapes, UnsavedShapesContext } from "./draw/unsaved-shapes";
import { fetchLayerRender, type LayerRenderData } from "./render-data";

export interface BuilderSeed { map: MapWithLayers; renders: Record<string, LayerRenderData> }
export interface BuilderRecoveryProps { recoverySeed?: BuilderSeed; onRecovered?: (seed: BuilderSeed) => void }
/** The map is out of the person's reach: reading it again cannot help. */
export class BuilderGone extends Error {}

/** Read everything before discarding any draft. The new key retires all local controls. */
export async function readBuilderRecovery(mapId: string): Promise<BuilderSeed> {
  const response = await fetch(`/api/maps/${mapId}`, { cache: "no-store" });
  if (response.status === 403 || response.status === 404) throw new BuilderGone(await readApiError(response));
  if (!response.ok) throw new Error(await readApiError(response));
  const map = await response.json() as MapWithLayers;
  const entries = await Promise.all(map.layers.map(async layer => [layer.id, await fetchLayerRender(layer.id)] as const));
  return { map, renders: Object.fromEntries(entries) };
}
export function withBuilderRecovery<P extends object>(Editor: ComponentType<P & BuilderRecoveryProps>) {
  return function BuilderRecovery(props: P) {
    const [recovery, setRecovery] = useState<{ seed: BuilderSeed; version: number } | null>(null);
    // A new drawing needs only a map that is up to date: the next editor
    // sends the shapes that this one could not.
    const [shapes] = useState(() => new UnsavedShapes());
    return <UnsavedShapesContext.Provider value={shapes}>
      {/* While published maps are paused the builder's Publish button says so:
          the header's own mark stands back from the first paint on. */}
      <span hidden data-publish-says-pause />
      <MapReopening view={recovery?.seed.map.viewport}>
        <Editor {...props} key={recovery?.version ?? 0} recoverySeed={recovery?.seed}
          onRecovered={seed => setRecovery(current => ({ seed, version: (current?.version ?? 0) + 1 }))} />
      </MapReopening>
    </UnsavedShapesContext.Provider>;
  };
}
