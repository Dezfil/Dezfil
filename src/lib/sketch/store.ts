import { withStorageRecovery } from "@/lib/system/storage-reserve";
import { rethrowStorageFailure } from "@/lib/system/storage-errors";
import { notifyPicture } from "@/lib/pictures/hooks";
import { withTrustedMutation } from "@/lib/trusted-mutation";
import { currentTrustedOperation, type TrustedOperation } from "@/lib/trusted-operation";
import { trustedQueueTurn } from "@/lib/trusted-queue";
import { registerAccountFile, removeAccountFile } from "@/lib/ingest/file-ownership";
import { documentFacts } from "@/lib/metadata/document-facts";
import { recordDocumentChanges, requireDocumentRevision } from "@/lib/metadata/revisions";
import { requireOwnedResource, resourceAbsent } from "@/lib/auth/owned-resource";
import { distinctName } from "@/lib/distinct-name";
import { getLayer, getMap, listLayers } from "@/lib/metadata/map-queries";
import { listOwnedTables, updateOwnedTableData, deleteOwnedTable, ownedDependentLayerIds } from "@/lib/metadata/owned-tables";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { requireFilingAddition, requirePermitted } from "@/lib/auth/reach";
import { getAccount } from "@/lib/metadata/accounts";
import { fileTable, mapProjectId } from "@/lib/metadata/projects";
import { mapHome } from "@/lib/metadata/maps";
import { randomUUID } from "node:crypto";
import type { Database } from "better-sqlite3";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import { ApiError } from "@/lib/api/errors";
import { lit, measureArtifact } from "@/lib/ingest/ingest";
import { retireArtifact } from "@/lib/ingest/retire";
import { metadataDb } from "@/lib/metadata/db";
import { touchProjectsOf } from "@/lib/metadata/projects";
import {
  registerTable,
  type DataTable,
} from "@/lib/metadata/tables";
import {
  deleteLayer,
  insertLayer,
  nextOrdinal,
  updateMapFields,
  type Layer,
} from "@/lib/metadata/maps";
import {
  purgeStepsReferencing,
  purgeTargetSteps,
} from "@/lib/metadata/history";
import { recordShape, type ShapeStep } from "./shape-steps";
import { addedBefore, begunBefore, begunWith, sentShapeId } from "./shape-once";
import { drawingChange, type DrawingChange } from "./version";
import { removeTileArtifacts } from "@/lib/tiles/build";
import { dropTableView } from "@/lib/query/views";
import { layerCycleColor } from "@/lib/style/palettes";
import { instanceDefaults } from "@/lib/settings/defaults";
import { POINTS_VIZ } from "@/lib/viz";
import type { LayerStyle } from "@/lib/style/style";
import { sketchBaseName } from "./naming";
import { namesRead } from "./names-read";
import { ownerOf, readFeatures, requireSketch, type StoredSketchFeature } from "./read";
export { listFeatures, mapSketches, type StoredSketchFeature, type SketchSummary } from "./read";
import {
  asSketchFeature,
  sketchFeatureError,
  sketchGeometryWkt,
} from "./geometry";

/**
 * The sketch store: drawn features live as ordinary GeoParquet tables —
 * this module owns their lifecycle. Every mutation rewrites the whole
 * artifact and swaps it under the table's stable id and name, in the
 * materialization mold: write, measure, keyed swap, retire. Same-sketch
 * mutations are serialized here, in process, because the keyed swap alone
 * cannot see a race — a sketch's name and id never change across
 * generations, so two concurrent writers would both "succeed" and one
 * would silently vanish.
 *
 * Every drawn, moved and deleted shape is a step of its map's history,
 * written in the transaction that swaps the table, so the two cannot
 * disagree (shape-steps.ts says which map, and what a step holds). The
 * layer and the table a first shape mints are no step, and their deletion
 * writes none: it takes the steps of the table's shapes along.
 */

/* ---------------- serialization ---------------- */

const laneKey = Symbol.for("dezfil.sketch-lanes");
const laneHost = globalThis as typeof globalThis & { [laneKey]?: Map<string, Promise<unknown>> };
const lanes = laneHost[laneKey] ??= new Map<string, Promise<unknown>>();
export async function drainSketchWrites(ids: readonly string[]): Promise<void> {
  while (ids.some(id => lanes.has(id))) await Promise.all(ids.flatMap(id => lanes.get(id) ?? []));
}

export function serializeSketchMutation<T>(key: string, work: () => Promise<T>): Promise<T> {
  const tail = lanes.get(key) ?? Promise.resolve();
  const { running: run, result } = trustedQueueTurn(tail, work);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  lanes.set(key, settled);
  void settled.then(() => {
    // A completed predecessor must not remove a newer queued mutation.
    if (lanes.get(key) === settled) lanes.delete(key);
  });
  return result;
}

/* ---------------- registry helpers ---------------- */

function setSourceParams(
  ref: { name: string; id: string },
  params: Record<string, unknown>,
  db = metadataDb(),
): void {
  db.prepare(`UPDATE data_tables SET source_params = ? WHERE name = ? AND id = ?`).run(
    JSON.stringify(params),
    ref.name,
    ref.id,
  );
}

/* ---------------- the artifact ---------------- */

function absOf(rel: string): string {
  return path.join(dataDir(), rel);
}

async function writeArtifact(
  features: StoredSketchFeature[],
  accountId: string,
): Promise<{ rel: string; abs: string }> {
  const rel = path.join("tables", `${randomUUID()}.parquet`);
  const abs = absOf(rel);
  registerAccountFile(accountId, abs);
  try {
    await mkdir(path.dirname(abs), { recursive: true });
    const select = features.length
      ? `SELECT * FROM (VALUES ${features
          .map(
            (f) =>
              `(${lit(f.id)}, ${lit(f.kind)}, ST_GeomFromText(${lit(
                sketchGeometryWkt(f.geometry),
              )}))`,
          )
          .join(", ")}) AS t(feature_id, kind, geom)`
      : `SELECT CAST(NULL AS VARCHAR) AS feature_id, CAST(NULL AS VARCHAR) AS kind,
                CAST(NULL AS GEOMETRY) AS geom WHERE false`;
    await withConnection(async (conn) => {
      await conn.runAndReadAll(
        `COPY (${select}) TO ${lit(abs)} (FORMAT PARQUET)`,
      );
    });
    return { rel, abs };
  } catch (error) {
    currentTrustedOperation()?.refuseIfFinal(error);
    await removeAccountFile(abs, { force: true });
    rethrowStorageFailure(error);
    throw error;
  }
}

/* ---------------- creation ---------------- */

/** The explicit all-families style (plan: the mixed default hides lines —
 * a sketch layer must draw points, lines and polygons from birth). Only its
 * color follows the instance's color cycle; the rest is its own. */
function sketchLayerStyle(ordinal: number, palette: string): LayerStyle {
  const cycle = layerCycleColor(ordinal, palette);
  return {
    fill: { type: "constant", color: cycle },
    fillOpacity: 0.45,
    stroke: cycle,
    strokeOpacity: 0.95,
    strokeWidth: 2,
    pointRadius: 4,
    opacity: 1,
  };
}

export interface CreatedSketch {
  table: DataTable;
  layerId: string;
  layerName: string;
  editRevision: string;
  featureId: string;
  historyStep: ShapeStep | null;
  drawing: DrawingChange;
}

const quoted = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

/** How a sketch layer names its dataset in its map's home: plainly where the
 * drawer is the home, else qualified with the drawer's SQL name, so the layer
 * never binds a same-named dataset of the home's. Both parts of the qualified
 * name are quoted: a SQL name may also be a keyword (`order`, `group`). */
function sketchReference(scope: AccountScope, mapId: string, name: string, db = metadataDb()): string {
  if (mapHome(mapId, db) === scope.accountId) return name;
  return `${quoted(getAccount(scope.accountId, db)!.sqlName)}.${quoted(name)}`;
}

/** Whether the drawer may file their sketch into the map's project: the
 * filing rule, whose refusal leaves the sketch unfiled. */
function mayFile(scope: AccountScope, tableId: string, projectId: string, db = metadataDb()): boolean {
  try {
    requireFilingAddition(scope, "dataset", tableId, projectId, db);
    return true;
  } catch {
    return false;
  }
}

/**
 * First commit: one failure-safe outcome minting the dataset and its
 * owning layer together, provenance recorded, and the shape's own history
 * step: undoing it takes the shape and leaves the empty layer. The
 * artifact is written first; every registry write shares one transaction;
 * a failed transaction removes the artifact.
 *
 * Anyone who may change the map's content draws on it. The dataset is the
 * drawer's own, filed into the map's project as the drawer may file, and
 * the layer names it unambiguously in the map's home.
 *
 * A shape sent with a `featureId` begins one drawing, however often it is
 * sent: the map it is sent for the second time has changed by the first.
 */
export async function createSketch(
  scope: AccountScope,
  mapId: string,
  feature: unknown,
  opts: { expectedRevision?: unknown; signal?: AbortSignal; featureId?: unknown } = {},
): Promise<CreatedSketch> {
  return withTrustedMutation({ kind: "sketch-change", name: "Sketch change", signal: opts.signal }, async operation => {
    requireAccountScope(scope);
    requirePermitted(scope, "map", mapId, "sketch");
    const sentId = sentShapeId(opts.featureId);
    const before = sentId && begunBefore(scope, mapId, sentId, metadataDb());
    if (before) return before;
    requireDocumentRevision(scope, { kind: "map", id: mapId, expectedRevision: opts.expectedRevision });
    const refusal = sketchFeatureError(feature);
    if (refusal) throw new ApiError("invalid_sketch_feature", refusal, 400);
    const map = getMap(mapId)!;

    const stored: StoredSketchFeature = { ...asSketchFeature(feature), id: sentId ?? randomUUID() };
    const { rel, abs } = await writeArtifact([stored], scope.accountId);
    try {
      const meta = await withConnection((conn) =>
        measureArtifact(conn, abs, "geom"),
      );
      const db = metadataDb();
      const created = db.transaction((): CreatedSketch => {
        requirePermitted(scope, "map", mapId, "sketch", db);
        // The same shape sent twice at once: the other one was faster.
        const faster = sentId && begunBefore(scope, mapId, sentId, db);
        if (faster) return faster;
        requireDocumentRevision(scope, { kind: "map", id: mapId, expectedRevision: opts.expectedRevision }, db);
        operation.assertCanCommit();
        const table = registerTable(
          scope,
          {
            id: randomUUID(),
            sourceFilename: null,
            format: "geoparquet",
            file: rel,
            geometryColumn: meta.geometryColumn,
            geometryType: meta.geometryType,
            crsAssumed: false,
            headerSuspect: false,
            rowCount: meta.rowCount,
            createdAt: new Date().toISOString(),
            source: "sketch",
            sourceParams: { mapId, mapName: map.name },
            importedAt: null,
          },
          sketchBaseName(map.name),
          db,
          namesRead(scope, db),
        );
        // The sketch follows its map's project as it is AT THIS COMMIT —
        // read inside the transaction, not from the map object captured
        // before the artifact build — where its drawer may file it.
        const projectId = mapProjectId(mapId, db);
        if (projectId && mayFile(scope, table.id, projectId, db)) fileTable(table.id, projectId, db);
        const ordinal = nextOrdinal(mapId, db);
        const now = new Date().toISOString();
        const layer: Layer = {
          id: randomUUID(),
          mapId,
          // By the names on the map: the table goes by the map's name of today
          // and by its drawer, so its number says nothing here.
          name: distinctName("Sketch", listLayers(mapId, db).map((one) => one.name)),
          sql: `SELECT * FROM ${sketchReference(scope, mapId, table.name, db)}`,
          style: sketchLayerStyle(ordinal, instanceDefaults(db)["newLayer.colorCycle"]),
          visible: true,
          tooltip: null,
          popup: null,
          publishedFields: null,
          inLegend: true,
          viz: POINTS_VIZ,
          filters: [],
          legendTitle: null,
          legendLabels: null,
          legendAttrs: null,
          ordinal,
          createdAt: now,
          updatedAt: now,
        };
        insertLayer(layer, db);
        recordDocumentChanges(scope, [{ kind: "map", id: mapId }], db);
        const { editRevision } = documentFacts({ kind: "map", id: mapId }, db);
        const params = { mapId, mapName: map.name, layerId: layer.id, ...(sentId ? begunWith(sentId, editRevision) : {}) };
        setSourceParams({ name: table.name, id: table.id }, params, db);
        const drawn = { ...table, sourceParams: params };
        return {
          table: drawn,
          historyStep: recordShape(scope, drawn, [], [stored], db),
          drawing: drawingChange(drawn, null),
          layerId: layer.id,
          layerName: layer.name,
          editRevision,
          featureId: stored.id,
        };
      })();
      if (created.table.file !== rel) {
        await removeAccountFile(abs, { force: true });
        return created;
      }
      operation.markCommitted();
      notifyPicture(mapId);
      return created;
    } catch (error) {
      currentTrustedOperation()?.refuseIfFinal(error);
      await removeAccountFile(abs, { force: true });
      rethrowStorageFailure(error);
    throw error;
    }
  });
}

/* ---------------- mutations ---------------- */

interface MutationResult {
  table: DataTable;
  rowCount: number;
  /** The step this change made on a map's history, or null where it made none. */
  historyStep: ShapeStep | null;
  drawing: DrawingChange;
}

/** Refuses a change that names the drawing's layer once that layer is gone
 * from its map: its table can stay with its drawer, as when somebody else
 * deletes the layer, and no map would show the change. */
function requireDrawnLayer(sketch: DataTable, layerId: unknown): void {
  if (layerId === undefined || layerId === null) return;
  if (typeof layerId !== "string") throw new ApiError("invalid_request", "layerId must be a layer's id.", 400);
  const { mapId, layerId: own } = ownerOf(sketch);
  if (layerId !== own || !mapId || getLayer(layerId)?.mapId !== mapId)
    throw new ApiError("sketch_gone", `The layer of "${sketch.name}" was deleted; nothing was written.`, 409);
}

/** What a change of a shape may bring besides itself. */
interface ChangeOptions {
  signal?: AbortSignal;
  /** The drawing's layer, as whoever draws knows it. */
  layerId?: unknown;
}

async function mutate(
  scope: AccountScope,
  name: string,
  transform: (features: StoredSketchFeature[]) => StoredSketchFeature[],
  { signal, layerId }: ChangeOptions,
  /** What the change is answered with where it was made before. */
  before?: (sketch: DataTable) => Promise<MutationResult | null>,
): Promise<MutationResult> {
  return withTrustedMutation({ kind: "sketch-change", name: "Sketch change", signal: signal }, async operation => {
    const keyed = requireSketch(scope, name);
    return serializeSketchMutation(keyed.id, async () => {
      const fresh = requireSketch(scope, name);
      // The name alone is not identity: a cascaded sketch's
      // reclaimed name resolves the REPLACEMENT, and the keyed swap would
      // then happily write an old session's feature into the new dataset.
      if (fresh.id !== keyed.id)
        throw new ApiError(
          "sketch_gone",
          `"${name}" was deleted and its name reclaimed while this change was in flight; nothing was written.`,
          409,
        );
      requireDrawnLayer(fresh, layerId);
      const made = await before?.(fresh);
      if (made) return made;
      return rewriteSketch(scope, fresh, operation, transform, (swap, features, next, db) => {
        requireDrawnLayer(fresh, layerId);
        const table = swap();
        return { table, rowCount: table.rowCount, historyStep: recordShape(scope, fresh, features, next, db), drawing: drawingChange(table, fresh) };
      });
    });
  });
}

/**
 * Write a sketch's next artifact and commit it, inside the sketch's lane.
 * `commit` runs in the one transaction that decides: it checks what must
 * still hold, calls `swap` to put the new artifact in place, and writes what
 * stands or falls with it. When it refuses, or anything before it fails, the
 * new artifact goes and the sketch is as it was.
 */
export async function rewriteSketch<T>(
  scope: AccountScope,
  sketch: DataTable,
  operation: TrustedOperation,
  transform: (features: StoredSketchFeature[]) => StoredSketchFeature[],
  commit: (
    swap: () => DataTable,
    features: StoredSketchFeature[],
    next: StoredSketchFeature[],
    db: Database,
  ) => T,
): Promise<T> {
  const features = await readFeatures(absOf(sketch.file));
  const next = transform(features);
  const { rel, abs } = await writeArtifact(next, scope.accountId);
  try {
    const meta = await withConnection((conn) =>
      measureArtifact(conn, abs, "geom"),
    );
    const db = metadataDb();
    const swap = (): DataTable => {
      const swapped = updateOwnedTableData(
        scope,
        { name: sketch.name, id: sketch.id, file: sketch.file },
        {
          file: rel,
          geometryColumn: meta.geometryColumn,
          geometryType: meta.geometryType,
          crsAssumed: false,
          headerSuspect: false,
          rowCount: meta.rowCount,
          importedAt: new Date().toISOString(),
        },
        db,
      );
      if (!swapped)
        throw new ApiError(
          "sketch_gone",
          `"${sketch.name}" was deleted or replaced while this change was in flight; nothing was written.`,
          409,
        );
      return {
        ...sketch,
        file: rel,
        geometryColumn: meta.geometryColumn,
        geometryType: meta.geometryType,
        rowCount: meta.rowCount,
      };
    };
    const result = db.transaction(() => {
      operation.assertCanCommit();
      return commit(swap, features, next, db);
    })();
    operation.markCommitted();
    if (typeof sketch.sourceParams?.mapId === "string") notifyPicture(sketch.sourceParams.mapId);
    // The replaced artifact retires on the operation's cleanup path: a
    // failure there is logged, never answered, and never touches the
    // artifact just committed.
    operation.defer(() => { registerAccountFile(scope.accountId, sketch.file); retireArtifact(absOf(sketch.file)); });
    return result;
  } catch (error) {
    currentTrustedOperation()?.refuseIfFinal(error);
    await removeAccountFile(abs, { force: true });
    rethrowStorageFailure(error);
    throw error;
  }
}

export async function appendFeature(
  scope: AccountScope,
  name: string,
  feature: unknown,
  options: ChangeOptions = {},
  /** The id the shape was sent with: sent again, it is added once. */
  featureId?: unknown,
): Promise<MutationResult & { featureId: string }> {
  requireAccountScope(scope);
  const sentId = sentShapeId(featureId);
  const refusal = sketchFeatureError(feature);
  if (refusal) throw new ApiError("invalid_sketch_feature", refusal, 400);
  const stored: StoredSketchFeature = { ...asSketchFeature(feature), id: sentId ?? randomUUID() };
  const result = await mutate(scope, name, (features) => [...features, stored], options,
    sentId ? (sketch) => addedBefore(sketch, absOf(sketch.file), sentId, metadataDb()) : undefined);
  return { ...result, featureId: stored.id };
}

export async function deleteFeature(
  scope: AccountScope,
  name: string,
  featureId: string,
  options: ChangeOptions = {},
): Promise<MutationResult> {
  return mutate(scope, name, (features) => {
    if (!features.some((f) => f.id === featureId))
      throw new ApiError(
        "feature_not_found",
        `No drawn feature "${featureId}" in "${name}".`,
        404,
      );
    return features.filter((f) => f.id !== featureId);
  }, options);
}

/**
 * The one permitted edit: move exactly one vertex of a
 * polygon-kind shape. Kind and vertex count are preserved by
 * construction; the moved ring passes the same structural gate as a
 * fresh commit.
 */
export async function moveVertex(
  scope: AccountScope,
  name: string,
  featureId: string,
  vertexIndex: number,
  position: unknown,
  options: ChangeOptions = {},
): Promise<MutationResult> {
  return mutate(scope, name, (features) => {
    const feature = features.find((f) => f.id === featureId);
    if (!feature)
      throw new ApiError(
        "feature_not_found",
        `No drawn feature "${featureId}" in "${name}".`,
        404,
      );
    if (feature.kind !== "polygon" && feature.kind !== "freehand")
      throw new ApiError(
        "vertex_move_refused",
        "Vertex move applies to drawn polygons and freehand shapes only.",
        409,
      );
    const ring = (feature.geometry as { coordinates: [number, number][][] })
      .coordinates[0];
    if (
      !Number.isInteger(vertexIndex) ||
      vertexIndex < 0 ||
      vertexIndex >= ring.length - 1
    )
      throw new ApiError(
        "vertex_move_refused",
        `Vertex index must be between 0 and ${ring.length - 2}.`,
        400,
      );
    const moved = ring.slice();
    moved[vertexIndex] = position as [number, number];
    if (vertexIndex === 0) moved[moved.length - 1] = position as [number, number];
    const next: StoredSketchFeature = {
      ...feature,
      geometry: { type: "Polygon", coordinates: [moved] },
    };
    const refusal = sketchFeatureError({
      kind: next.kind,
      geometry: next.geometry,
    });
    if (refusal) throw new ApiError("invalid_sketch_feature", refusal, 400);
    return features.map((f) => (f.id === featureId ? next : f));
  }, options);
}

/* ---------------- reads ---------------- */

/** The sketch a layer owns by recorded provenance, when it owns one —
 * the layer-delete route's cascade test (enforced at the API, not
 * inferred client-side). */
export function sketchOwnedByLayer(scope: AccountScope, layerId: string): DataTable | null {
  // Only the acting account's own sketch cascades: a layer drawing someone
  // else's sketch is removed alone, and their dataset stays.
  requirePermitted(scope, "layer", layerId, "edit");
  return (
    listOwnedTables(scope).find(
      (t) => t.source === "sketch" && ownerOf(t).layerId === layerId,
    ) ?? null
  );
}

/* ---------------- the cascade ---------------- */

function ownsMap(scope: AccountScope, mapId: string, db = metadataDb()): boolean {
  const row = db.prepare("SELECT owner_id FROM maps WHERE id = ?").get(mapId) as { owner_id: string | null } | undefined;
  return row?.owner_id === requireAccountScope(scope, db);
}

export interface CascadeResult {
  editRevision?: string;
  layerId: string | null;
  mapId: string | null;
}

/**
 * Deleting the owner: the provenance-named owning
 * layer, its bound widgets, the dataset, the artifact and the tile
 * artifacts leave together. No new history step is written, and every
 * step that targeted the owner leaves the timeline — replay can neither
 * restore nor error on destroyed state. Unrelated steps survive.
 *
 * Only the sketch's own drawer deletes it. Removing one's own sketch layer
 * (`from: "layer"`) keeps that cascade on any map whose content one may
 * change. Deleting the sketch dataset itself never modifies another person's
 * map: on one's own map the cascade stands, on anyone else's the layer stays
 * and fails by name for whoever opens it.
 */
export async function cascadeDeleteSketch(scope: AccountScope, name: string, from: "layer" | "dataset" = "dataset", opts: { expectedRevision?: unknown; signal?: AbortSignal } = {}): Promise<CascadeResult> {
  return withTrustedMutation({ kind: "sketch-change", name: "Sketch change", signal: opts.signal, storage: false }, async operation => {
    const keyed = requireSketch(scope, name);
    return serializeSketchMutation(keyed.id, async () => {
      const fresh = requireSketch(scope, name);
      if (fresh.id !== keyed.id)
        throw new ApiError(
          "sketch_gone",
          `"${name}" was deleted and its name reclaimed while this cascade was in flight; nothing was removed.`,
          409,
        );
      const recorded = ownerOf(fresh);
      // Every dependent layer's tile artifacts leave with the table: a duplicate with a PMTiles
      // archive would otherwise
      // keep serving deleted rows instead of the standing missing-table
      // state. Snapshot before the registry row disappears.
      const dependents = ownedDependentLayerIds(scope, fresh.name);
      const db = metadataDb();
      const { mapId, layerId, editRevision } = await withStorageRecovery(() => db.transaction(() => {
        requireOwnedResource(scope, "dataset", fresh.id, db);
        let { mapId, layerId } = recorded;
        if (mapId && layerId) {
          const map = getMap(mapId, db);
          if (map && from === "dataset" && !ownsMap(scope, mapId, db)) {
            // Someone else's map keeps its layer, whatever became of it.
            mapId = layerId = null;
          } else {
            const layer = getLayer(layerId, db);
            if (!map || !layer || layer.mapId !== mapId) throw resourceAbsent();
            if (from === "layer") {
              requirePermitted(scope, "layer", layerId, "edit", db);
              requireDocumentRevision(scope, { kind: "map", id: mapId, expectedRevision: opts.expectedRevision }, db);
            }
          }
        }
        operation.assertCanCommit();
        if (mapId && layerId) {
          const map = getMap(mapId, db);
          if (map) {
            const remaining = map.widgets.filter((w) => w.layerId !== layerId);
            if (remaining.length !== map.widgets.length)
              updateMapFields(mapId, { widgets: remaining }, db);
            // A manual legend arrangement loses the owner's slot with it
            // — unrecorded, like the whole cascade, which purges rather
            // than replays its history.
            if (map.legendOrder?.includes(layerId)) {
              const pruned = map.legendOrder.filter((lid) => lid !== layerId);
              updateMapFields(
                mapId,
                { legendOrder: pruned.length ? pruned : null },
                db,
              );
            }
            purgeTargetSteps(mapId, layerId, db);
            purgeStepsReferencing(mapId, layerId, db);
          }
          deleteLayer(layerId, db);
          recordDocumentChanges(scope, [{ kind: "map", id: mapId }], db);
        }
        // The set the sketch leaves must notice (found at review): the
        // cascade removes the membership row but cannot advance the
        // project's clock.
        touchProjectsOf({ tableId: fresh.id }, db);
        deleteOwnedTable(scope, fresh, db);
        return { mapId, layerId, ...(mapId ? { editRevision: documentFacts({ kind: "map", id: mapId }, db).editRevision } : {}) };
      })());
      operation.markCommitted();
      if (mapId) notifyPicture(mapId);
      // What follows the commit runs on the operation's cleanup path, last
      // deferred first: tile artifacts, then the view, then the artifact's
      // retirement. A failed step is logged, never answered, and does not
      // stop the others.
      operation.defer(() => { registerAccountFile(scope.accountId, fresh.file); retireArtifact(absOf(fresh.file)); });
      operation.defer(() => dropTableView(scope, fresh.name).catch((error: unknown) => {
        console.warn(
          `sketch cascade: view drop failed for ${fresh.name}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }));
      for (const dependent of new Set([...(layerId ? [layerId] : []), ...dependents]))
        operation.defer(() => removeTileArtifacts(dependent));
      return { layerId, mapId, ...(editRevision ? { editRevision } : {}) };
    });
  });
}

export function sketchWritesForTests(): string[] { return [...lanes.keys()]; }
