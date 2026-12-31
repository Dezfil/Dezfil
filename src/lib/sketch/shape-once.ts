import type { Database } from "better-sqlite3";
import { ApiError } from "@/lib/api/errors";
import type { AccountScope } from "@/lib/auth/scope";
import { withConnection } from "@/lib/duckdb";
import { lit } from "@/lib/ingest/ingest";
import { drawnStepOf } from "@/lib/metadata/history";
import { getLayer } from "@/lib/metadata/map-queries";
import { listOwnedTables } from "@/lib/metadata/owned-tables";
import type { DataTable } from "@/lib/metadata/tables";
import { ownerOf } from "./read";
import type { ShapeStep } from "./shape-steps";
import { drawingVersion, type DrawingChange } from "./version";

/**
 * A shape that is sent again. Whoever draws may name the shape, and sends it
 * again under the same name while no answer comes: it may be stored already,
 * and is then answered as it was the first time and not drawn a second time.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id a shape was sent with, or null where the server is to give it one.
 * Capital letters make no other id. */
export function sentShapeId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && UUID.test(value)) return value.toLowerCase();
  throw new ApiError("invalid_request", "featureId must be a UUID.", 400);
}

/** What the record of a drawn table keeps of the shape that began it, where
 * that shape was sent with an id. */
interface Begun {
  featureId: string;
  /** The map's edit revision as the new layer left it. */
  editRevision: string;
}
export const begunWith = (featureId: string, editRevision: string): { begun: Begun } => ({ begun: { featureId, editRevision } });

/** The step a shape's drawing made, and the drawing as it is now. */
function answered(table: DataTable, featureId: string, db: Database): { historyStep: ShapeStep | null; drawing: DrawingChange } {
  return { historyStep: drawnStepOf(table.id, featureId, db), drawing: { ...drawingVersion(table), previous: null } };
}

/** The drawing this shape has begun on a map already, while its layer stands
 * there. */
export function begunBefore(scope: AccountScope, mapId: string, featureId: string, db: Database) {
  for (const table of listOwnedTables(scope, db)) {
    if (table.source !== "sketch") continue;
    const begun = table.sourceParams?.begun as Begun | undefined;
    const { mapId: of, layerId } = ownerOf(table);
    if (begun?.featureId !== featureId || of !== mapId || !layerId) continue;
    const layer = getLayer(layerId, db);
    if (layer?.mapId !== mapId) continue;
    return { table, layerId, layerName: layer.name, editRevision: begun.editRevision, featureId, ...answered(table, featureId, db) };
  }
  return null;
}

/** The shape as a drawn table holds it already, or null. */
export async function addedBefore(table: DataTable, abs: string, featureId: string, db: Database) {
  const found = await withConnection((conn) =>
    conn.runAndReadAll(`SELECT 1 FROM read_parquet(${lit(abs)}) WHERE feature_id = ${lit(featureId)} LIMIT 1`));
  return found.getRows().length ? { table, rowCount: table.rowCount, ...answered(table, featureId, db) } : null;
}
