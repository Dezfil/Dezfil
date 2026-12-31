import type { Database } from "better-sqlite3";
import { isPermitted } from "@/lib/auth/reach";
import type { AccountScope } from "@/lib/auth/scope";
import { purgeShape, recordShapeStep, stableJson, type HistoryImage, type HistoryOp } from "@/lib/metadata/history";
import { getLayer } from "@/lib/metadata/map-queries";
import type { DataTable } from "@/lib/metadata/tables";
import type { SketchGeometry, SketchKind } from "./geometry";
import { ownerOf, type StoredSketchFeature } from "./read";

/**
 * Drawn shapes in the map's history. One change of one shape is one step:
 * its images hold the shape before and after, whole, with the place it had
 * among the others, so putting an image back needs nothing else.
 */

/** Which step a change made, and on which map's history. */
export interface ShapeStep {
  mapId: string;
  id: string;
}

/** A shape as a step keeps it: `at` is its place in the drawn table. */
interface ShapeImage extends HistoryImage {
  id: string;
  kind: SketchKind;
  geometry: SketchGeometry;
  at: number;
}

const flat = ([lng, lat]: readonly number[]): [number, number] => [lng, lat];

/** Only what the table stores: a program may send a shape with members of its
 * own, or positions with a height. */
function plain(geometry: SketchGeometry): SketchGeometry {
  if (geometry.type === "Point") return { type: "Point", coordinates: flat(geometry.coordinates) };
  if (geometry.type === "LineString") return { type: "LineString", coordinates: geometry.coordinates.map(flat) };
  return { type: "Polygon", coordinates: [geometry.coordinates[0].map(flat)] };
}

function imageOf(features: readonly StoredSketchFeature[], id: string): ShapeImage | null {
  const at = features.findIndex((feature) => feature.id === id);
  if (at < 0) return null;
  const { kind, geometry } = features[at];
  return { id, kind, geometry: plain(geometry), at };
}

/** The one shape that differs between two states of a drawn table. */
function changedShape(
  was: readonly StoredSketchFeature[],
  now: readonly StoredSketchFeature[],
): { id: string; op: HistoryOp; before: ShapeImage | null; after: ShapeImage | null } | null {
  const held = new Map(was.map((feature) => [feature.id, feature]));
  const kept = new Set(now.map((feature) => feature.id));
  const id = (now.find((feature) => held.get(feature.id) !== feature) ?? was.find((feature) => !kept.has(feature.id)))?.id;
  if (id === undefined) return null;
  const before = imageOf(was, id), after = imageOf(now, id);
  if (stableJson(before) === stableJson(after)) return null;
  return { id, op: !before ? "add" : !after ? "delete" : "update", before, after };
}

/**
 * Record a change of a drawn table inside the transaction that swaps it.
 *
 * The step goes to the map the table was drawn on, while that map still has
 * the drawn layer. A copy of the map that reads the table gets none: its
 * history is its own. And a drawer who may no longer change that map writes
 * nothing into its history, as with any other change of it. In all these
 * cases the shape changes without a step, and the steps it had leave with
 * the change: they would put an older form back over it.
 */
export function recordShape(
  scope: AccountScope,
  table: DataTable,
  was: readonly StoredSketchFeature[],
  now: readonly StoredSketchFeature[],
  db: Database,
): ShapeStep | null {
  const change = changedShape(was, now);
  if (!change) return null;
  const { id, op, before, after } = change, { mapId, layerId } = ownerOf(table);
  if (!mapId || !layerId || getLayer(layerId, db)?.mapId !== mapId || !isPermitted(scope, "map", mapId, "sketch", db)) {
    purgeShape(table.id, id, db);
    return null;
  }
  return { mapId, id: recordShapeStep(scope, { mapId, layerId, tableId: table.id, op, before, after }, db) };
}

/** Whether a drawn table holds one shape as a step's image does, or lacks it
 * where the image is null. Its place among the others is not compared: that
 * moves with shapes the step says nothing of. */
export function holdsShape(
  features: readonly StoredSketchFeature[],
  id: string,
  image: HistoryImage | null,
): boolean {
  const found = features.find((feature) => feature.id === id);
  if (!found || !image) return !found && !image;
  const { kind, geometry } = image as ShapeImage;
  return found.kind === kind && stableJson(plain(found.geometry)) === stableJson(geometry);
}

/** A drawn table with one shape put back as a step's image holds it, or taken
 * out where the image is null. Every other shape stays as it is, and one that
 * is there already keeps its place. */
export function withShape(
  features: readonly StoredSketchFeature[],
  id: string,
  image: HistoryImage | null,
): StoredSketchFeature[] {
  const others = features.filter((feature) => feature.id !== id);
  if (!image) return others;
  const { kind, geometry, at } = image as ShapeImage, there = features.findIndex((feature) => feature.id === id);
  const place = there < 0 ? at : there;
  return [...others.slice(0, place), { id, kind, geometry }, ...others.slice(place)];
}

/** The shape a step is about. */
export function shapeIdOf(step: { before: HistoryImage | null; after: HistoryImage | null }): string {
  return ((step.after ?? step.before) as ShapeImage).id;
}
