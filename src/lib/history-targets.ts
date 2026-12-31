import type { AccountScope } from "@/lib/auth/scope";
import { AuthError } from "@/lib/auth/errors";
import { canReach } from "@/lib/auth/reach";
import { ApiError } from "@/lib/api/errors";
import type { AccountActor } from "./account-actor";
import { accountActors } from "./metadata/account-actors";
import { metadataDb } from "./metadata/db";
import { stableJson, type HistoryStep } from "./metadata/history";
import type { Layer, MapRecord } from "./metadata/maps";
import { requireMapFor } from "./map-access";
import { historyChangesPublication, requireLivePublicationChange } from "./publication-settings";
import { requireOfferedReplay } from "./basemap-rule";
import { admitHistoryTarget } from "./history-admission-cache";
import { requireShapeReplay } from "./sketch/replay";
import { drawingVersion, type DrawingVersion } from "./sketch/version";
import { shapeIdOf } from "./sketch/shape-steps";

export interface HistoryTarget {
  /** Each step with the thing it changed: `name` is the map's or the layer's
   * name now, and for a layer that is not on the map the one it had last. For
   * a drawn shape it is the layer it was drawn into, with `featureId` for the
   * shape itself and `drawing` for the state its table is in, both only for
   * who can read that table.
   * `follows`: the map's part in adding or removing a layer, and no change of
   * its own. */
  steps: { id: string; scope: HistoryStep["scope"]; targetId: string; name: string; op: HistoryStep["op"]; featureId?: string; drawing?: DrawingVersion; follows?: true; author: AccountActor | null; createdAt: string }[];
  eligible: boolean;
  reason: string | null;
}

/** The target with what its shapes' steps say of the drawing: which shape it
 * was, and the state the table is in now. Whoever reaches a map reads its
 * history, but may have no access to a table that one of its layers draws, and
 * must not see that table change either. So this is added last, when nothing
 * is waited for any more: access can end while a target is checked. */
export function withDrawings(scope: AccountScope, target: HistoryTarget | null, steps: HistoryStep[]): HistoryTarget | null {
  const drawingOf = (step: HistoryStep) => {
    if (step.scope !== "shape" || !step.tableId || !canReach(scope, "dataset", step.tableId)) return {};
    const table = metadataDb().prepare("SELECT id, file FROM data_tables WHERE id = ?").get(step.tableId) as { id: string; file: string };
    return { featureId: shapeIdOf(step), drawing: drawingVersion(table) };
  };
  return target && { ...target, steps: target.steps.map((told, i) => ({ ...told, ...drawingOf(steps[i]) })) };
}

/** What each step's target is called: the name it has now, or, for a layer
 * that is not on the map, the last one the steps recorded for it. */
function targetNames(map: MapRecord, layers: Layer[], steps: HistoryStep[]): string[] {
  const names = new Map<string, string>();
  for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
    const recorded = (step.after ?? step.before)?.name;
    if (step.scope === "layer" && typeof recorded === "string") names.set(step.targetId, recorded);
  }
  for (const layer of layers) names.set(layer.id, layer.name);
  return steps.map(step => step.scope === "map" ? map.name : names.get(step.targetId) ?? "Layer");
}

/** Whether a step of the map is only what a layer added or removed in the same
 * gesture brings with it: the widgets bound to it, its place in the legend. */
function followsLayer(step: HistoryStep, steps: HistoryStep[]): boolean {
  if (step.scope !== "map") return false;
  const moved = new Set(steps.filter(other => other.scope === "layer" && other.op !== "update").map(other => other.targetId));
  const without = (value: unknown, field: string) => stableJson((Array.isArray(value) ? value : [])
    .filter(entry => !moved.has(field === "widgets" ? entry?.layerId : entry)));
  const fields = Object.keys(step.after ?? {});
  return moved.size > 0 && fields.length > 0 && fields.every(field =>
    (field === "widgets" || field === "legendOrder") && without(step.before?.[field], field) === without(step.after?.[field], field));
}

/** Explain the complete contiguous target using the same admission rules as
 * replay. Unknown historic actors stay unknown, including after transfer. */
export async function historyTarget(scope: AccountScope, map: MapRecord, layers: Layer[], steps: HistoryStep[], direction: "undo" | "redo", revision: string): Promise<HistoryTarget | null> {
  if (!steps.length) return null;
  const labels = accountActors(steps.map(step => step.authorId));
  const names = targetNames(map, layers, steps);
  const target: HistoryTarget = {
    steps: steps.map((step, i) => ({ id: step.id, scope: step.scope, targetId: step.targetId, name: names[i], op: step.op,
      ...(followsLayer(step, steps) ? { follows: true as const } : {}),
      author: step.authorId ? labels.get(step.authorId) ?? null : null, createdAt: step.createdAt })),
    eligible: true, reason: null,
  };
  try {
    requireMapFor(scope, map.id, "edit");
    if (historyChangesPublication(map, layers, steps, direction)) {
      requireMapFor(scope, map.id, "publication");
      requireLivePublicationChange(scope, map.id);
    }
    if (steps[0].scope === "shape") requireShapeReplay(scope, steps[0]);
    requireOfferedReplay(map, steps, direction);
    await admitHistoryTarget(scope, map.id, revision, steps, direction);
  } catch (error) {
    if (!(error instanceof ApiError || error instanceof AuthError)) throw error;
    target.eligible = false;
    target.reason = error.message;
  }
  return target;
}
