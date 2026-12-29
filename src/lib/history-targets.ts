import type { AccountScope } from "@/lib/auth/scope";
import { AuthError } from "@/lib/auth/errors";
import { ApiError } from "@/lib/api/errors";
import type { AccountActor } from "./account-actor";
import { accountActors } from "./metadata/account-actors";
import type { HistoryStep } from "./metadata/history";
import type { Layer, MapRecord } from "./metadata/maps";
import { requireMapFor } from "./map-access";
import { historyChangesPublication, requireLivePublicationChange } from "./publication-settings";
import { requireOfferedReplay } from "./basemap-rule";
import { admitHistoryTarget } from "./history-admission-cache";

export interface HistoryTarget {
  /** Each step with the thing it changed: `name` is the map's or the layer's
   * name now, and for a layer that is not on the map the one it had. */
  steps: { id: string; scope: HistoryStep["scope"]; targetId: string; name: string; op: HistoryStep["op"]; author: AccountActor | null; createdAt: string }[];
  eligible: boolean;
  reason: string | null;
}

/** What each step's target is called: the name it has now, or, for a layer a
 * step takes off the map or puts back, the one its recorded row carries. A
 * later update in the same gesture reads it from there too. */
function targetNames(map: MapRecord, layers: Layer[], steps: HistoryStep[]): string[] {
  const names = new Map<string, string>();
  for (const step of steps) {
    const recorded = step.op === "update" ? undefined : (step.before ?? step.after)?.name;
    if (step.scope === "layer" && typeof recorded === "string") names.set(step.targetId, recorded);
  }
  for (const layer of layers) names.set(layer.id, layer.name);
  return steps.map(step => step.scope === "map" ? map.name : names.get(step.targetId) ?? "Layer");
}

/** Explain the complete contiguous target using the same admission rules as
 * replay. Unknown historic actors stay unknown, including after transfer. */
export async function historyTarget(scope: AccountScope, map: MapRecord, layers: Layer[], steps: HistoryStep[], direction: "undo" | "redo", revision: string): Promise<HistoryTarget | null> {
  if (!steps.length) return null;
  const labels = accountActors(steps.map(step => step.authorId));
  const names = targetNames(map, layers, steps);
  const target: HistoryTarget = {
    steps: steps.map((step, i) => ({ id: step.id, scope: step.scope, targetId: step.targetId, name: names[i], op: step.op,
      author: step.authorId ? labels.get(step.authorId) ?? null : null, createdAt: step.createdAt })),
    eligible: true, reason: null,
  };
  try {
    requireMapFor(scope, map.id, "edit");
    if (historyChangesPublication(map, layers, steps, direction)) {
      requireMapFor(scope, map.id, "publication");
      requireLivePublicationChange(scope, map.id);
    }
    requireOfferedReplay(map, steps, direction);
    await admitHistoryTarget(scope, map.id, revision, steps, direction);
  } catch (error) {
    if (!(error instanceof ApiError || error instanceof AuthError)) throw error;
    target.eligible = false;
    target.reason = error.message;
  }
  return target;
}
