"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { layerUnavailable } from "../layer-failure";
import type { LayerRenderData } from "../render-data";

/** Answers that say nothing of the layer: another try may draw it. */
const NOT_THE_LAYER = new Set(["network", "internal", "rate_limited", "query_engine_ended"]);

/** Whether this page asked for a layer and it cannot be drawn. A layer whose
 * data is not this person's to see is another matter. */
const undrawable = (render: LayerRenderData): boolean =>
  !render.ok && !layerUnavailable(render) && !NOT_THE_LAYER.has(render.error?.code ?? "internal");

const Undrawn = createContext("");

/** The open map's page says which layers it could not draw. A query can be
 * described and still give nothing to draw, which only drawing it shows. */
export function UndrawnLayers({ renders, children }: { renders: Record<string, LayerRenderData>; children: ReactNode }) {
  // By name, so that what else changes in a drawing asks nobody to draw again.
  const ids = Object.keys(renders).filter((id) => undrawable(renders[id])).sort().join("\n");
  return <Undrawn.Provider value={ids}>{children}</Undrawn.Provider>;
}

/** The ids of those layers; none away from an open map. */
export function useUndrawn(): ReadonlySet<string> {
  const ids = useContext(Undrawn);
  return useMemo(() => new Set(ids ? ids.split("\n") : []), [ids]);
}
