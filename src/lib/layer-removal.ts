import { notifyPicture } from "@/lib/pictures/hooks";
import { documentFacts, type DocumentFacts } from "./metadata/document-facts";
import { recordDocumentChanges, requireDocumentRevision } from "@/lib/metadata/revisions";
import { randomUUID } from "node:crypto";
import { metadataDb } from "@/lib/metadata/db";
import {
  getMap,
  deleteLayer,
  updateMapFields,
} from "@/lib/metadata/maps";
import { purgeShapeSteps, recordStep } from "@/lib/metadata/history";
import { removeTileArtifacts } from "@/lib/tiles/build";
import { requireLayerFor } from "./layer-access";
import { layerImage } from "./layer-history-image";
import type { AccountScope } from "@/lib/auth/scope";

/**
 * The layer deletion cascade, out of `layer-service.ts` (at-touch
 * decomposition slice — this is the piece touched).
 *
 * Delete a layer, recording it whole so an undo restores it in place.
 * Widgets bound to the layer go with it in the same undoable step: undo
 * restores layer and widgets together, redo removes both — no orphan is
 * ever stored. A manual legend arrangement loses the deleted layer's
 * slot in the same gesture, recorded with the cascade, so one undo
 * restores the layer and its place alike. Tile artifacts go with it; a
 * restore rebuilds them at render time — tile building is idempotent.
 *
 * A layer somebody else drew leaves without their dataset, but the steps of
 * its shapes leave the history: while it is gone their drawer may change the
 * dataset without a step, so an older one must not be put back over that.
 */
export async function removeLayer(
  scope: AccountScope,
  id: string,
  opts: { groupId?: string | null; expectedRevision?: unknown } = {},
): Promise<DocumentFacts> {
  const mapId = requireLayerFor(scope, id, "edit").mapId;
  const facts = metadataDb().transaction(() => {
    const layer = requireLayerFor(scope, id, "edit");
    requireDocumentRevision(scope, { kind: "map", id: layer.mapId, expectedRevision: opts.expectedRevision });
    const map = getMap(layer.mapId);
    const widgets = map?.widgets ?? [];
    const bound = widgets.filter((w) => w.layerId === id);
    const arrangement = map?.legendOrder ?? null;
    const arranged = arrangement?.includes(id) === true;
    // A shared group makes the cascade one undo gesture.
    const groupId =
      bound.length || arranged
        ? (opts.groupId ?? randomUUID())
        : opts.groupId;
    if (bound.length) {
      const remaining = widgets.filter((w) => w.layerId !== id);
      updateMapFields(layer.mapId, { widgets: remaining });
      recordStep({
        mapId: layer.mapId,
        scope: "map",
        targetId: layer.mapId,
        op: "update",
        before: { widgets },
        after: { widgets: remaining },
        groupId,
      }, metadataDb(), scope);
    }
    if (arrangement && arranged) {
      const pruned = arrangement.filter((lid) => lid !== id);
      updateMapFields(layer.mapId, {
        legendOrder: pruned.length ? pruned : null,
      });
      recordStep({
        mapId: layer.mapId,
        scope: "map",
        targetId: layer.mapId,
        op: "update",
        before: { legendOrder: arrangement },
        after: { legendOrder: pruned.length ? pruned : null },
        groupId,
      }, metadataDb(), scope);
    }
    purgeShapeSteps(layer.mapId, id);
    deleteLayer(id);
    recordDocumentChanges(scope, [{ kind: "map", id: layer.mapId }]);
    recordStep({
      mapId: layer.mapId,
      scope: "layer",
      targetId: id,
      op: "delete",
      before: layerImage(layer),
      after: null,
      groupId,
    }, metadataDb(), scope);
    return documentFacts({ kind: "map", id: layer.mapId });
  })();
  notifyPicture(mapId);
  await removeTileArtifacts(id);
  return facts;
}
