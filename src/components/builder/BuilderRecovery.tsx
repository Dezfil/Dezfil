"use client";
import { useState, type ComponentType } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { readApiError } from "../api";
import { historyBeforeDrawing, readHistory } from "./read-history";
import { fetchLayerRender, type LayerRenderData } from "./render-data";
import type { SharedHistory } from "./shared-history";

/** `history` was there before the renders were asked for, or is null. */
export interface BuilderSeed { map: MapWithLayers; history: SharedHistory | null; renders: Record<string, LayerRenderData> }
export interface BuilderRecoveryProps { recoverySeed?: BuilderSeed; onRecovered?: (seed: BuilderSeed) => void }
/** The map is out of the person's reach: reading it again cannot help. */
export class BuilderGone extends Error {}

/** Read everything before discarding any draft. The new key retires all local controls. */
export async function readBuilderRecovery(mapId: string): Promise<BuilderSeed> {
  const reading = fetch(`/api/maps/${mapId}`, { cache: "no-store" }), asked = readHistory(mapId);
  const response = await reading;
  if (response.status === 403 || response.status === 404) throw new BuilderGone(await readApiError(response));
  if (!response.ok) throw new Error(await readApiError(response));
  const map = await response.json() as MapWithLayers;
  const history = await historyBeforeDrawing(mapId, (map as { editRevision?: string }).editRevision, asked);
  const entries = await Promise.all(map.layers.map(async layer => [layer.id, await fetchLayerRender(layer.id)] as const));
  return { map, history, renders: Object.fromEntries(entries) };
}
export function withBuilderRecovery<P extends object>(Editor: ComponentType<P & BuilderRecoveryProps>) {
  return function BuilderRecovery(props: P) {
    const [recovery, setRecovery] = useState<{ seed: BuilderSeed; version: number } | null>(null);
    return <>
      {/* While published maps are paused the builder's Publish button says so:
          the header's own mark stands back from the first paint on. */}
      <span hidden data-publish-says-pause />
      <Editor {...props} key={recovery?.version ?? 0} recoverySeed={recovery?.seed}
        onRecovered={seed => setRecovery(current => ({ seed, version: (current?.version ?? 0) + 1 }))} />
    </>;
  };
}
