import type { LastChange } from "../../sharing/LastChanged";
import type { SharedHistory } from "../shared-history";

/** Who took a layer off the map, where that is the last thing that happened
 * to it. A change after it hides it, and then nobody is named: who changed the
 * map last did not remove the layer. Nor does the history say who took the
 * removal back and did it again, but that is later than the step it keeps. */
export async function removalOf(mapId: string, layerId: string): Promise<LastChange | null> {
  const response = await fetch(`/api/maps/${mapId}/history`, { cache: "no-store" }).catch(() => null);
  const { undoTarget, lastChangedAt }: SharedHistory & LastChange = response?.ok ? await response.json() : {};
  const step = undoTarget?.steps.find(({ scope, targetId, op }) => scope === "layer" && targetId === layerId && op === "delete");
  // The step is written right after the change it belongs to.
  return step && lastChangedAt && step.createdAt >= lastChangedAt ? { lastChangedAt, lastChangedBy: step.author } : null;
}
