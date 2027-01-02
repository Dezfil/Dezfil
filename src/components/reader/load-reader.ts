import type { MapWithLayers } from "@/lib/metadata/maps";
import { fetchLayerRender, type LayerRenderData } from "../builder/render-data";
import { readAgain } from "../read-again";
import { readJson } from "../read-failure";

export type LayerRenders = Readonly<Record<string, LayerRenderData>>;

/**
 * The answers of a map's layers, each by itself as it comes, so that the map
 * can stand before the last one is there. Whoever shows them takes `here`,
 * what has come so far, and is told when that changes.
 */
export class LayerAnswers {
  /** What has come so far: a new object with every answer. */
  here: LayerRenders;
  private readonly coming: Readonly<Record<string, Promise<LayerRenderData>>>;
  private readonly told = new Set<() => void>();

  constructor(layerIds: readonly string[], ask: (layerId: string) => Promise<LayerRenderData>, here: LayerRenders = {}) {
    this.here = here;
    this.coming = Object.fromEntries(layerIds.map((id) => [id, ask(id).then((data) => {
      this.here = { ...this.here, [id]: data };
      for (const tell of [...this.told]) tell();
      return data;
    })]));
  }

  /** One layer's answer, there or on its way; nothing for a layer that was not asked for. */
  of(layerId: string): Promise<LayerRenderData> | undefined {
    return Object.hasOwn(this.coming, layerId) ? this.coming[layerId] : undefined;
  }

  /** Settles once the last one is there. None is ever refused: a layer that
   * failed answers so. */
  async all(): Promise<LayerRenders> {
    await Promise.all(Object.values(this.coming));
    return this.here;
  }

  subscribe = (tell: () => void): (() => void) => {
    this.told.add(tell);
    return () => { this.told.delete(tell); };
  };
}

/** Answers that are all there already. */
export function answersHere(renders: LayerRenders): LayerAnswers {
  return new LayerAnswers([], () => Promise.reject(new Error("No layer is asked for.")), renders);
}

/** A map that was read to be shown, its layers' answers still on their way. */
export interface ReaderData {
  map: MapWithLayers;
  /** The project the map is filed in, when the reader reaches it. */
  projectId: string | null;
  answers: LayerAnswers;
}

/** The map, and every layer's render asked for as soon as it names them,
 * reads only. A layer's failed render is that layer's state, never the page's. */
export async function loadReader(
  mapId: string,
  { fetcher = fetch, signal }: { fetcher?: typeof fetch; signal?: AbortSignal } = {},
): Promise<ReaderData> {
  const map = await readJson<MapWithLayers & { projectId?: string | null }>(
    "load the map", `/api/maps/${mapId}`, signal ? { signal } : {}, (url, init) => readAgain(url, init, fetcher),
  );
  const answers = new LayerAnswers(map.layers.map((l) => l.id), (id) => fetchLayerRender(id, fetcher, signal));
  return { map, projectId: map.projectId ?? null, answers };
}
