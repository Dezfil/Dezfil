import { notifyPicture } from "@/lib/pictures/hooks";
import { documentFacts, type DocumentFacts } from "./metadata/document-facts";
import { recordDocumentChanges, requireDocumentRevision } from "./metadata/revisions";
import { ERROR_CATALOGUE } from "./api/error-catalogue";
import { historyTarget, withDrawings, type HistoryTarget } from "./history-targets";
import { assertHistoryRefs } from "./map-history-refs";
import type { AccountScope } from "@/lib/auth/scope";
import { ApiError } from "@/lib/api/errors";
import { metadataDb } from "@/lib/metadata/db";
import { removeTileArtifacts } from "@/lib/tiles/build";
import { insertLayer, updateMapFields, updateLayerFields, deleteLayer, reorderLayers,
  type Layer, type MapWithLayers } from "@/lib/metadata/maps";
import { undoSteps, redoSteps, setHistoryCursor, historyAvailability,
  type HistoryAvailability, type HistoryImage, type HistoryStep } from "@/lib/metadata/history";
import { requireMap, requireMapFor, mapWithLayersFor } from "./map-access";
import { refuseTemplateDocument } from "./templates/map-read";
import { historyChangesPublication, requireLivePublicationChange } from "./publication-settings";
import { requireOfferedReplay } from "./basemap-rule";
import { listLayers } from "@/lib/metadata/maps";
import { HISTORY_STEP_HEADER } from "./edit-basis";
import { admitMapSql, recheckSaved, savesAsOwner, type SavedAdmission } from "./save-admission";
import { historyChanged, replayShape } from "./sketch/replay";
import type { DrawingChange } from "./sketch/version";

/** The map + fresh history availability — what undo/redo return, and what
 * the builder seeds its buttons from. */
export interface MapWithHistory extends MapWithLayers, DocumentFacts {
  history: MapHistoryAvailability;
  /** Where the step was a drawn shape's: what became of its drawing. */
  drawing?: DrawingChange;
}

export interface MapHistoryAvailability extends HistoryAvailability, DocumentFacts {
  undoTarget: HistoryTarget | null;
  redoTarget: HistoryTarget | null;
}

function captureHistory(scope: AccountScope, id: string) {
  // A template's map has no history.
  refuseTemplateDocument(id);
  return metadataDb().transaction(() => ({
    map: requireMap(scope, id), layers: listLayers(id),
    facts: documentFacts({ kind: "map", id }),
    undo: undoSteps(id), redo: redoSteps(id), availability: historyAvailability(id),
  }))();
}
async function presentHistory(scope: AccountScope, id: string, snapshot: ReturnType<typeof captureHistory>): Promise<MapHistoryAvailability> {
  const [undoTarget, redoTarget] = await Promise.all([
    historyTarget(scope, snapshot.map, snapshot.layers, snapshot.undo, "undo", snapshot.facts.editRevision),
    historyTarget(scope, snapshot.map, snapshot.layers, snapshot.redo, "redo", snapshot.facts.editRevision),
  ]);
  requireMap(scope, id);
  return { ...snapshot.availability, ...snapshot.facts,
    undoTarget: withDrawings(scope, undoTarget, snapshot.undo), redoTarget: withDrawings(scope, redoTarget, snapshot.redo) };
}
export async function mapHistory(scope: AccountScope, id: string): Promise<MapHistoryAvailability> {
  return presentHistory(scope, id, captureHistory(scope, id));
}

/**
 * Apply one step's recorded image — verbatim, straight to the repositories,
 * never through the edit pipeline: coupled server-side adjustments must not
 * drift a revert. Rows deleted here are collected so their tile artifacts
 * can be removed after the transaction.
 */
function applyStep(
  step: HistoryStep,
  direction: "undo" | "redo",
  removedLayers: string[],
): void {
  const image = direction === "undo" ? step.before : step.after;
  if (step.op === "update") {
    if (step.scope === "map") {
      const { layerOrder, ...rest } = image as HistoryImage & {
        layerOrder?: string[];
      };
      if (Object.keys(rest).length) {
        updateMapFields(step.targetId, rest as Parameters<typeof updateMapFields>[1]);
      }
      if (layerOrder) reorderLayers(step.mapId, layerOrder);
    } else {
      updateLayerFields(
        step.targetId,
        image as Parameters<typeof updateLayerFields>[1],
      );
    }
    return;
  }
  // add/delete: undoing an add (or redoing a delete) removes the row;
  // the opposite direction re-inserts the recorded row whole — same id,
  // same ordinal, so later steps referencing it stay valid.
  const removes =
    (step.op === "add") === (direction === "undo");
  if (removes) {
    deleteLayer(step.targetId);
    removedLayers.push(step.targetId);
  } else {
    insertLayer(image as unknown as Layer);
  }
}

/** The layer SQL a replay would put back: a layer update's recorded SQL, or a
 * whole layer re-inserted. */
function restoredSql(steps: HistoryStep[], direction: "undo" | "redo"): string[] {
  const sql = new Set<string>();
  for (const step of steps) {
    const image = direction === "undo" ? step.before : step.after;
    if (step.scope === "layer" && image && typeof image.sql === "string") sql.add(image.sql);
  }
  return [...sql];
}

/** What one undo or redo would replay now: read whole each time it is asked. */
const nextSteps = (id: string, direction: "undo" | "redo") => direction === "undo" ? undoSteps(id) : redoSteps(id);

/** What the caller means to replay: the state of the map they saw, the step
 * they saw next, by the id the history read gives it, and the state of the
 * drawing they saw where that step is a drawn shape's. */
interface Meant { expectedRevision?: unknown; step?: unknown; version?: unknown }

/** The step the caller names must be the one that comes next. A drawn shape's
 * has to be named: drawing leaves the map's revision as it is, so without a
 * name two quick undos, or one with a shape drawn in between, would take back
 * whatever is newest by then. */
function requireMeantStep(next: HistoryStep | undefined, named: unknown): void {
  if (named !== undefined && named !== null) {
    if (next?.id !== named) throw historyChanged();
  } else if (next?.scope === "shape") {
    throw new ApiError("invalid_request",
      `The next change is a drawn shape. Read the map's history and send the id of that step in ${HISTORY_STEP_HEADER}.`, 400);
  }
}

const stepKey = (steps: HistoryStep[]) => steps.map((step) => step.id).join("|");

/**
 * A replay by someone other than the map's owner restores SQL only on the
 * terms of a direct save: every dataset it names within their own reach in
 * the map's home. Admitted before the replay's transaction, which applies
 * only the steps admitted and refuses whole if the timeline moved meanwhile.
 */
async function admitReplay(scope: AccountScope, id: string, direction: "undo" | "redo", { expectedRevision, step }: Meant):
  Promise<{ key: string; saved: SavedAdmission[] } | null> {
  const map = requireMapFor(scope, id, "edit");
  const steps = nextSteps(id, direction);
  // A replay that would change a publication setting is refused before any
  // SQL it restores is evaluated.
  if (historyChangesPublication(map, listLayers(id), steps, direction)) { requireMapFor(scope, id, "publication"); requireLivePublicationChange(scope, id); }
  // A replay that would put back a basemap an admin hid, or a style address
  // this instance does not take now, is refused as choosing it anew.
  requireOfferedReplay(map, steps, direction);
  assertHistoryRefs(scope, id, steps, direction);
  requireDocumentRevision(scope, { kind: "map", id, expectedRevision });
  requireMeantStep(steps[0], step);
  if (savesAsOwner(scope, "map", id)) return null;
  const saved: SavedAdmission[] = [];
  for (const sql of restoredSql(steps, direction)) saved.push(await admitMapSql(scope, id, sql));
  return { key: stepKey(steps), saved };
}

/** A drawn shape's step is replayed alone, with the shape's own rules. The
 * map itself does not change by it, so its revision stays. */
async function applyShapeStep(scope: AccountScope, id: string, direction: "undo" | "redo", step: HistoryStep,
  meant: Meant): Promise<MapWithHistory> {
  const accepted = await replayShape(scope, step, direction, {
    seen: meant.version,
    admit: () => {
      requireMapFor(scope, id, "edit");
      requireDocumentRevision(scope, { kind: "map", id, expectedRevision: meant.expectedRevision });
      requireMeantStep(step, meant.step);
      requireMeantStep(nextSteps(id, direction)[0], step.id);
    },
    settle: (drawing) => {
      setHistoryCursor(id, direction === "undo" ? step.seq - 1 : step.seq);
      return { map: mapWithLayersFor(scope, id, "edit"), history: captureHistory(scope, id), drawing };
    },
  });
  return { ...accepted.map, history: await presentHistory(scope, id, accepted.history), drawing: accepted.drawing };
}

async function applyHistory(
  scope: AccountScope,
  id: string,
  direction: "undo" | "redo",
  meant: Meant,
): Promise<MapWithHistory> {
  requireMapFor(scope, id, "edit");
  const [next] = nextSteps(id, direction);
  if (next?.scope === "shape") return applyShapeStep(scope, id, direction, next, meant);
  const removedLayers: string[] = [];
  const admitted = await admitReplay(scope, id, direction, meant);
  const accepted = metadataDb().transaction(() => {
    // Undo and redo are content changes; one that would put back or take
    // away a publication setting is the owner's alone, refused whole, and on
    // a live publication who may publish decides it too.
    const map = requireMapFor(scope, id, "edit");
    const steps = nextSteps(id, direction);
    // A shape drawn since the admission does not move the map's revision, and
    // its step is replayed in its own way.
    if (steps[0]?.scope === "shape") throw historyChanged();
    if (historyChangesPublication(map, listLayers(id), steps, direction)) { requireMapFor(scope, id, "publication"); requireLivePublicationChange(scope, id); }
    requireOfferedReplay(map, steps, direction);
    if (admitted) recheckSaved(scope, ...admitted.saved);
    assertHistoryRefs(scope, id, steps, direction);
    requireDocumentRevision(scope, { kind: "map", id, expectedRevision: meant.expectedRevision });
    requireMeantStep(steps[0], meant.step);
    if (steps.length === 0) {
      throw new ApiError(
        "invalid_request",
        direction === "undo" ? "Nothing to undo." : "Nothing to redo.",
        409,
      );
    }
    // The steps applied are the steps admitted, by the standing admitted.
    const owner = savesAsOwner(scope, "map", id);
    if (admitted ? owner || admitted.key !== stepKey(steps) : !owner) {
      throw new ApiError("stale_revision", ERROR_CATALOGUE.stale_revision, 409);
    }
    for (const step of steps) applyStep(step, direction, removedLayers);
    const last = steps[steps.length - 1];
    setHistoryCursor(id, direction === "undo" ? last.seq - 1 : last.seq);
    recordDocumentChanges(scope, [{ kind: "map", id }]);
    return { map: mapWithLayersFor(scope, id, "edit"), history: captureHistory(scope, id) };
  })();
  notifyPicture(id);
  await Promise.all(removedLayers.map((lid) => removeTileArtifacts(lid)));
  return { ...accepted.map, history: await presentHistory(scope, id, accepted.history) };
}

/** Revert the latest step. Only consecutive edits in one group by the same actor undo together. */
export function undoChange(scope: AccountScope, id: string, meant: Meant = {}): Promise<MapWithHistory> {
  return applyHistory(scope, id, "undo", meant);
}

/** Re-apply the most recently undone step. Only consecutive edits in one group by the same actor redo together. */
export function redoChange(scope: AccountScope, id: string, meant: Meant = {}): Promise<MapWithHistory> {
  return applyHistory(scope, id, "redo", meant);
}
