import type { Database } from "better-sqlite3";
import { ApiError } from "@/lib/api/errors";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { resourceAbsent } from "@/lib/auth/owned-resource";
import { permissionRefused } from "@/lib/auth/reach";
import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { accountLabels, inactiveAccounts } from "@/lib/metadata/accounts";
import { metadataDb } from "@/lib/metadata/db";
import { purgeShape, type HistoryStep } from "@/lib/metadata/history";
import { getLayer } from "@/lib/metadata/map-queries";
import { tableFromRow, type DataTable, type TableRow } from "@/lib/metadata/tables";
import { frozenWords, ownerWords } from "@/lib/refusal-words";
import { withTrustedMutation } from "@/lib/trusted-mutation";
import { ownerOf } from "./read";
import { holdsShape, shapeIdOf, withShape } from "./shape-steps";
import { rewriteSketch, serializeSketchMutation } from "./store";
import { drawingChange, drawingVersion, type DrawingChange } from "./version";

/**
 * Taking a drawn shape's step back, or doing it again. The other steps of a
 * map's history are rows and are put back in one synchronous transaction; a
 * shape lives in a file, so its step is put back as any change of a drawn
 * table is made: in the table's own turn, into a new file, with everything
 * that must still hold checked again in the transaction that swaps it.
 */

/** Whose shapes these are. A drawn table never changes hands, so its owner is
 * the author the step already names to everyone who reads the history. */
function othersShape(ownerId: string, db: Database): ApiError {
  const owner = accountLabels([ownerId], db).get(ownerId);
  if (!owner) return permissionRefused();
  return permissionRefused(inactiveAccounts([ownerId], db).size > 0
    ? frozenWords(owner.name, "drawing") : ownerWords(owner.name, "change these shapes"));
}

/**
 * The drawn table a shape's step belongs to, when the caller may put the
 * shape back: its layer is still on the map, and the table is the caller's
 * own. Undoing changes the shape, and only its drawer changes it, whatever
 * the caller may do to the rest of the map.
 */
export function requireShapeReplay(scope: AccountScope, step: HistoryStep, db: Database = metadataDb()): DataTable {
  const me = requireAccountScope(scope, db);
  const row = db.prepare("SELECT * FROM data_tables WHERE id = ?").get(step.tableId) as (TableRow & { owner_id: string }) | undefined;
  const table = row && tableFromRow(row);
  if (!table || table.source !== "sketch" || ownerOf(table).layerId !== step.targetId ||
    getLayer(step.targetId, db)?.mapId !== step.mapId) throw resourceAbsent();
  if (row.owner_id !== me) throw othersShape(row.owner_id, db);
  return table;
}

/** What comes next in the history is not the step the caller means. */
export function historyChanged(): ApiError {
  return new ApiError("history_changed", ERROR_CATALOGUE.history_changed, 409);
}

/**
 * Put one shape back as its step holds it. `admit` answers whether the step
 * may still be replayed, and refuses otherwise; it is asked at once, before
 * the file is written, and again in the transaction that decides. `settle`
 * runs there after the swap, and writes what stands or falls with it.
 *
 * `seen` is the state of the drawing the caller saw, where they say it. Any
 * other state by then refuses the replay, also one with the same step next
 * over the same shapes: they were changed and changed back unseen.
 *
 * The shape must be as the step left it. Where it is not, the table was
 * changed by something the history does not know of, and the step would
 * overwrite that: nothing changes, the shape's steps leave the history, and
 * the caller reads it again.
 */
export function replayShape<T>(
  scope: AccountScope,
  step: HistoryStep,
  direction: "undo" | "redo",
  { seen, admit, settle }: { seen?: unknown; admit: () => void; settle: (drawing: DrawingChange) => T },
): Promise<T> {
  const [left, image] = direction === "undo" ? [step.after, step.before] : [step.before, step.after];
  const shape = shapeIdOf(step);
  const asSeen = (db?: Database): DataTable => {
    const table = requireShapeReplay(scope, step, db);
    if (seen !== undefined && seen !== null && drawingVersion(table).version !== seen) throw historyChanged();
    return table;
  };
  return withTrustedMutation({ kind: "sketch-change", name: "Sketch change" }, async (operation) => {
    admit();
    const { id } = requireShapeReplay(scope, step);
    return serializeSketchMutation(id, async () => {
      // The turn may have come after another change of the same table.
      admit();
      const table = asSeen();
      return rewriteSketch(
        scope,
        table,
        operation,
        (features) => {
          if (holdsShape(features, shape, left)) return withShape(features, shape, image);
          metadataDb().transaction(() => {
            operation.assertCanCommit();
            admit();
            // What was read must still be the table's, or it says nothing of it.
            if (requireShapeReplay(scope, step).file === table.file) purgeShape(table.id, shape);
          })();
          throw historyChanged();
        },
        (swap, _was, _next, db) => {
          admit();
          asSeen(db);
          return settle(drawingChange(swap(), table));
        },
      );
    });
  });
}
