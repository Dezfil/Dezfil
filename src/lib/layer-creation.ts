import { notifyPicture } from "@/lib/pictures/hooks";
import { documentFacts, type DocumentFacts } from "./metadata/document-facts";
import { recordDocumentChanges, requireDocumentRevision } from "@/lib/metadata/revisions";
import { randomUUID } from "node:crypto";
import type { AccountScope } from "@/lib/auth/scope";
import { requireMapFor } from "./map-access";
import { answeredLayer, requireLayerFor } from "./layer-access";
import { admitLayerCreate } from "./layer-admission";
import { recheckSaved } from "./save-admission";
import { layerImage } from "./layer-history-image";
import { metadataDb } from "@/lib/metadata/db";
import { insertLayer, listLayers, updateMapFields, nextOrdinal, type Layer } from "@/lib/metadata/maps";
import { distinctName } from "./distinct-name";
import { recordStep } from "@/lib/metadata/history";
import { normalizeStyle, type LayerStyle } from "@/lib/style/style";
import { labelStyleForWrite } from "@/lib/style/label-recipe";
import { defaultStyle } from "@/lib/style/defaults";
import { instanceDefaults, newLayerLook } from "@/lib/settings/defaults";
import { POINTS_VIZ } from "@/lib/viz";

/** A new layer enters a manual legend arrangement at the top, durably
 * left unstored, its slot would re-derive from the panel on every render
 * and move when the panel does. Recorded in the add's own gesture, so
 * one undo removes layer and slot together. */
function enterArrangement(
  scope: AccountScope,
  mapId: string,
  layerId: string,
  arrangement: string[],
  groupId: string | null | undefined,
): void {
  const next = [layerId, ...arrangement];
  updateMapFields(mapId, { legendOrder: next });
  recordStep({
    mapId,
    scope: "map",
    targetId: mapId,
    op: "update",
    before: { legendOrder: arrangement },
    after: { legendOrder: next },
    groupId,
  }, metadataDb(), scope);
}

export async function createLayer(
  scope: AccountScope,
  mapId: string,
  input: { name: string; sql: string; style?: LayerStyle; /** The name is no one's choice: numbered where a layer of the map has it. */ distinctName?: boolean },
  opts: { groupId?: string | null; signal?: AbortSignal; expectedRevision?: unknown } = {},
): Promise<Layer & DocumentFacts> {
  // Admission (layer-admission.ts): the map under the acting scope, SQL
  // that draws geometry, and a given style valid with references the
  // result can honor.
  requireDocumentRevision(scope, { kind: "map", id: mapId, expectedRevision: opts.expectedRevision });
  const { geometryType, saved } = await admitLayerCreate(scope, mapId, input, opts.signal);
  const map = requireMapFor(scope, mapId, "edit");
  const now = new Date().toISOString();
  const ordinal = nextOrdinal(mapId);
  const layer: Layer = {
    id: randomUUID(),
    mapId,
    name: input.name,
    sql: input.sql,
    // Default colors cycle by creation order (kepler defaults), through the
    // instance's color cycle, with its opacities, line width and point
    // radius. A given style is kept as given and reads no default; its
    // label's choices are resolved as sent before the normaliser reads it.
    style: input.style
      ? normalizeStyle(labelStyleForWrite(input.style, map))
      : defaultStyle(geometryType, ordinal, newLayerLook(instanceDefaults())),
    visible: true,
    tooltip: null,
    popup: null,
    publishedFields: null,
    inLegend: true,
    viz: POINTS_VIZ,
    filters: [],
    legendTitle: null,
    legendLabels: null,
    legendLabelsByKey: null,
    legendAttrs: null,
    ordinal,
    createdAt: now,
    updatedAt: now,
  };
  const committed = metadataDb().transaction(() => {
    const arrangement = requireMapFor(scope, mapId, "edit").legendOrder;
    recheckSaved(scope, saved);
    requireDocumentRevision(scope, { kind: "map", id: mapId, expectedRevision: opts.expectedRevision });
    layer.ordinal = nextOrdinal(mapId);
    // Named with the layers there are now: what was added while the SQL was
    // read counts as well.
    if (input.distinctName) layer.name = distinctName(input.name, listLayers(mapId).map((one) => one.name));
    const groupId = arrangement
      ? (opts.groupId ?? randomUUID())
      : opts.groupId;
    insertLayer(layer);
    recordDocumentChanges(scope, [{ kind: "map", id: mapId }]);
    recordStep({
      mapId,
      scope: "layer",
      targetId: layer.id,
      op: "add",
      before: null,
      after: layerImage(layer),
      groupId,
    }, metadataDb(), scope);
    if (arrangement) enterArrangement(scope, mapId, layer.id, arrangement, groupId);
    return { ...answeredLayer(layer), ...documentFacts({ kind: "map", id: mapId }) };
  })();
  notifyPicture(committed.mapId);
  return committed;
}

/** Duplicate a layer in place: full copy — SQL, style, tooltip, legend flag —
 * with a suffixed name, stacked on top. */
export function duplicateLayer(
  scope: AccountScope,
  id: string,
  opts: { groupId?: string | null; expectedRevision?: unknown } = {},
): Layer & DocumentFacts {
  const committed = metadataDb().transaction(() => {
    const source = requireLayerFor(scope, id, "edit");
    requireDocumentRevision(scope, { kind: "map", id: source.mapId, expectedRevision: opts.expectedRevision });
    const now = new Date().toISOString();
    const copy: Layer = {
      ...source,
      id: randomUUID(),
      name: `${source.name} copy`,
      ordinal: nextOrdinal(source.mapId),
      createdAt: now,
      updatedAt: now,
    };
    const arrangement = requireMapFor(scope, source.mapId, "edit").legendOrder;
    const groupId = arrangement
      ? (opts.groupId ?? randomUUID())
      : opts.groupId;
    insertLayer(copy);
    recordDocumentChanges(scope, [{ kind: "map", id: source.mapId }]);
    recordStep({
      mapId: source.mapId,
      scope: "layer",
      targetId: copy.id,
      op: "add",
      before: null,
      after: layerImage(copy),
      groupId,
    }, metadataDb(), scope);
    if (arrangement)
      enterArrangement(scope, source.mapId, copy.id, arrangement, groupId);
    return { ...answeredLayer(copy), ...documentFacts({ kind: "map", id: source.mapId }) };
  })();
  notifyPicture(committed.mapId);
  return committed;
}
