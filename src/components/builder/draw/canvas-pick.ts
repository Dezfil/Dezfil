import type { FeaturePickResult, PickedFeature } from "../../map/canvas-pointer";
import { drawingHeld } from "./draft";
import { drawState, setDrawSelection, type DrawSelection } from "./draw-mode";

/** A drawing: its table by name and by id. */
export type DrawnTable = Pick<DrawSelection, "table" | "tableId">;

export const DRAWN_ELSEWHERE = "This shape was drawn in another map or layer. Change it there.";

/**
 * The builder's answer to a click on a map feature, before the canvas's
 * own cluster zoom and pop-up: an armed Tools picker takes the feature's
 * layer first; else a drawn shape's click selects that shape, when no
 * shape tool owns the map and the map takes changes. Selecting a shape closes a
 * pinned pop-up; a picker's pick leaves it standing. A copy of a map or of a
 * layer shows the shapes of the first one, which change there alone: somebody
 * who wants to select one is told so.
 */
export function builderCanvasPick(
  layerId: string,
  feature: PickedFeature,
  offerPickedLayer: (layerId: string) => boolean,
  sketchTableFor: (layerId: string) => DrawnTable | undefined,
  explain: (words: string) => void = () => {},
): FeaturePickResult {
  if (offerPickedLayer(layerId)) return true;
  const drawn = sketchTableFor(layerId);
  const tool = drawState().tool;
  if (!feature.featureId || !feature.kind || (tool !== null && tool !== "select") || drawingHeld()) return false;
  if (!drawn) {
    if (tool === "select") explain(DRAWN_ELSEWHERE);
    return false;
  }
  setDrawSelection({ layerId, ...drawn, featureId: feature.featureId, kind: feature.kind });
  return "selected";
}
