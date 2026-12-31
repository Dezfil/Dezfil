import { requireAccountScope, type AccountScope } from "@/lib/auth/scope";
import { randomUUID } from "node:crypto";
import type { Database } from "better-sqlite3";
import { metadataDb } from "./db";

/**
 * Per-map undo/redo timeline. Each step records the changed fields' before-
 * and after-images exactly as stored — the services capture them around
 * their writes; applying a step writes an image back verbatim. The map's
 * cursor is the seq of the newest applied step; steps above it are
 * redoable, and a new step discards them first (linear history).
 *
 * A step is of the map, of one of its layers, or of one drawn shape. A
 * shape's step targets the layer the shape was drawn into and carries the
 * drawn table's identity: it leaves with that table, whichever map holds it.
 */

export type HistoryScope = "map" | "layer" | "shape";
export type HistoryOp = "update" | "add" | "delete";

/** Field-name → recorded value. Whole-value per field, like the writes. */
export type HistoryImage = Record<string, unknown>;

export interface HistoryStep {
  authorId: string | null;
  id: string;
  mapId: string;
  seq: number;
  scope: HistoryScope;
  /** The map, or the layer: for a shape, the layer it was drawn into. */
  targetId: string;
  /** The drawn table of a shape's step; null on every other step. */
  tableId: string | null;
  op: HistoryOp;
  /** The changed fields as stored before the step; null for an add. */
  before: HistoryImage | null;
  /** The changed fields as stored after the step; null for a delete. */
  after: HistoryImage | null;
  /** Only consecutive edits sharing this group and the same actor undo/redo as one. */
  groupId: string | null;
  createdAt: string;
}

export interface HistoryAvailability {
  canUndo: boolean;
  canRedo: boolean;
}

/** Timeline depth per map; the oldest steps fall off. */
export const HISTORY_CAP = 100;

/** What the images of all of a map's shape steps may hold together. A shape
 * has up to ten thousand positions, so a hundred steps of them would grow
 * past any use: above this the oldest steps fall off, as they do at the cap. */
export const SHAPE_IMAGE_BYTES = 8 * 1024 * 1024;

/** Rapid same-shape writes within this window collapse into one step —
 * a slider drag is one PATCH per input event. Trailing: each merge
 * restarts the window, so a long drag stays a single step. */
export const COALESCE_MS = 3000;

/** A step without its images, which can be large: what tells which steps one
 * undo or redo takes. */
interface StepHead {
  author_id: string | null;
  id: string;
  map_id: string;
  seq: number;
  scope: string;
  target_id: string;
  table_id: string | null;
  op: string;
  group_id: string | null;
  created_at: string;
}
interface StepRow extends StepHead {
  before: string | null;
  after: string | null;
}
const HEAD = "id, map_id, seq, scope, target_id, table_id, op, group_id, created_at, author_id";

function stepFromRow(r: StepRow): HistoryStep {
  return {
    authorId: r.author_id,
    id: r.id,
    mapId: r.map_id,
    seq: r.seq,
    scope: r.scope as HistoryScope,
    targetId: r.target_id,
    tableId: r.table_id,
    op: r.op as HistoryOp,
    before: r.before ? (JSON.parse(r.before) as HistoryImage) : null,
    after: r.after ? (JSON.parse(r.after) as HistoryImage) : null,
    groupId: r.group_id,
    createdAt: r.created_at,
  };
}

/** JSON with object keys sorted at every depth — image comparisons must
 * not depend on construction order. */
export function stableJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortValue);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(o)
        .sort()
        .map((k) => [k, sortValue(o[k])]),
    );
  }
  return v;
}

/**
 * Before/after images over the given keys, keeping only fields whose stored
 * value actually changed — a write that changes nothing records nothing.
 */
export function diffImages(
  prior: Record<string, unknown>,
  fresh: Record<string, unknown>,
  keys: string[],
): { before: HistoryImage; after: HistoryImage } | null {
  const before: HistoryImage = {};
  const after: HistoryImage = {};
  let changed = false;
  for (const k of keys) {
    const was = prior[k] ?? null;
    const now = fresh[k] ?? null;
    if (stableJson(was) !== stableJson(now)) {
      before[k] = was;
      after[k] = now;
      changed = true;
    }
  }
  return changed ? { before, after } : null;
}

function cursorOf(mapId: string, db: Database): number {
  const row = db
    .prepare(`SELECT history_cursor AS c FROM maps WHERE id = ?`)
    .get(mapId) as { c: number } | undefined;
  if (!row) throw new Error(`unknown map: ${mapId}`);
  return row.c;
}

function sameKeys(a: HistoryImage | null, b: HistoryImage | null): boolean {
  const ka = Object.keys(a ?? {}).sort();
  const kb = Object.keys(b ?? {}).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}

/** Discard the redo branch. Returns the cursor, and whether there was a
 * branch: that marks the step now at the cursor as one the person
 * deliberately returned to. */
function discardRedo(mapId: string, db: Database): { cursor: number; hadRedo: boolean } {
  const cursor = cursorOf(mapId, db);
  const discarded = db
    .prepare(`DELETE FROM map_history WHERE map_id = ? AND seq > ?`)
    .run(mapId, cursor).changes;
  return { cursor, hadRedo: discarded > 0 };
}

/** Insert a step above the cursor and let the oldest fall off at the cap. */
function appendStep(
  step: Omit<HistoryStep, "id" | "seq">,
  cursor: number,
  db: Database,
): { id: string; seq: number } {
  const id = randomUUID();
  const seq = cursor + 1;
  db.prepare(
    `INSERT INTO map_history
       (id, map_id, seq, scope, target_id, table_id, op, before, after, group_id, created_at, author_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    step.mapId,
    seq,
    step.scope,
    step.targetId,
    step.tableId,
    step.op,
    step.before ? JSON.stringify(step.before) : null,
    step.after ? JSON.stringify(step.after) : null,
    step.groupId,
    step.createdAt,
    step.authorId,
  );
  setHistoryCursor(step.mapId, seq, db);
  db.prepare(`DELETE FROM map_history WHERE map_id = ? AND seq <= ?`).run(
    step.mapId,
    seq - HISTORY_CAP,
  );
  return { id, seq };
}

/**
 * Append a step: discard the redo branch, then either coalesce into the
 * newest step (same shape, within the window) or insert above the cursor;
 * prune past the cap. The caller decides *whether* a change is recorded
 * (no-op writes and unrecorded fields never reach here). A drawn shape's
 * step has its own way in, `recordShapeStep`.
 */
export function recordStep(
  input: {
    mapId: string;
    scope: Exclude<HistoryScope, "shape">;
    targetId: string;
    op: HistoryOp;
    before: HistoryImage | null;
    after: HistoryImage | null;
    groupId?: string | null;
    /** Clock override for the coalescing window — tests only. */
    at?: number;
  },
  db: Database = metadataDb(),
  actor?: AccountScope,
): void {
  const authorId = actor ? requireAccountScope(actor, db) : null;
  const now = input.at ?? Date.now();
  const groupId = input.groupId ?? null;
  db.transaction(() => {
    // Never merge across an undo boundary.
    const { cursor, hadRedo } = discardRedo(input.mapId, db);
    const top = db
      .prepare(`SELECT ${HEAD} FROM map_history WHERE map_id = ? AND seq = ?`)
      .get(input.mapId, cursor) as StepHead | undefined;
    const merge =
      !hadRedo &&
      top &&
      top.op === "update" &&
      input.op === "update" &&
      top.scope === input.scope &&
      top.target_id === input.targetId &&
      top.group_id === groupId &&
      top.author_id === authorId &&
      sameKeys(withImages([top], db)[0].before, input.before) &&
      now - Date.parse(top.created_at) <= COALESCE_MS;
    if (merge) {
      db.prepare(
        `UPDATE map_history SET after = ?, created_at = ? WHERE id = ?`,
      ).run(
        input.after ? JSON.stringify(input.after) : null,
        new Date(now).toISOString(),
        top.id,
      );
      return;
    }
    appendStep(
      {
        mapId: input.mapId,
        scope: input.scope,
        targetId: input.targetId,
        tableId: null,
        op: input.op,
        before: input.before,
        after: input.after,
        groupId,
        createdAt: new Date(now).toISOString(),
        authorId,
      },
      cursor,
      db,
    );
  })();
}

/**
 * Append the step of one drawn shape, inside the transaction that swaps the
 * drawn table, and answer its identity. A shape's step is never merged into
 * the one before it and belongs to no group: whoever takes it back names it,
 * and that name must mean one change for good.
 */
export function recordShapeStep(
  actor: AccountScope,
  input: {
    mapId: string;
    layerId: string;
    tableId: string;
    op: HistoryOp;
    before: HistoryImage | null;
    after: HistoryImage | null;
  },
  db: Database = metadataDb(),
): string {
  const authorId = requireAccountScope(actor, db);
  return db.transaction(() => {
    const { cursor } = discardRedo(input.mapId, db);
    const { id } = appendStep(
      {
        mapId: input.mapId,
        scope: "shape",
        targetId: input.layerId,
        tableId: input.tableId,
        op: input.op,
        before: input.before,
        after: input.after,
        groupId: null,
        createdAt: new Date(Date.now()).toISOString(),
        authorId,
      },
      cursor,
      db,
    );
    pruneShapeImages(input.mapId, db);
    return id;
  })();
}

/** The step that drew one shape, while a map's history holds it. */
export function drawnStepOf(tableId: string, featureId: string, db: Database = metadataDb()): { mapId: string; id: string } | null {
  const step = db.prepare(
    `SELECT map_id AS mapId, id FROM map_history
     WHERE table_id = ? AND op = 'add' AND json_extract(after, '$.id') = ? LIMIT 1`,
  ).get(tableId, featureId) as { mapId: string; id: string } | undefined;
  return step ?? null;
}

/** Keep the newest shape steps whose images fit the budget together. The
 * oldest one that does not takes every step below it along: a history with
 * a hole would undo past a change it still shows. */
function pruneShapeImages(mapId: string, db: Database): void {
  const sizes = db
    .prepare(
      `SELECT seq, COALESCE(OCTET_LENGTH(before), 0) + COALESCE(OCTET_LENGTH(after), 0) AS bytes
       FROM map_history WHERE map_id = ? AND scope = 'shape' ORDER BY seq DESC`,
    )
    .all(mapId) as { seq: number; bytes: number }[];
  let held = 0;
  for (const { seq, bytes } of sizes) {
    held += bytes;
    if (held < SHAPE_IMAGE_BYTES) continue;
    db.prepare(`DELETE FROM map_history WHERE map_id = ? AND seq <= ?`).run(mapId, seq);
    return;
  }
}

/**
 * The steps one undo reverts, newest first: the step at the cursor plus,
 * when it carries a group, the contiguous steps below sharing it. Only the
 * images of these steps are read.
 */
export function undoSteps(
  mapId: string,
  db: Database = metadataDb(),
): HistoryStep[] {
  const cursor = cursorOf(mapId, db);
  const heads = db
    .prepare(
      `SELECT ${HEAD} FROM map_history WHERE map_id = ? AND seq <= ?
       ORDER BY seq DESC LIMIT ?`,
    )
    .all(mapId, cursor, HISTORY_CAP) as StepHead[];
  return withImages(takeGroup(heads), db);
}

/**
 * The steps one redo re-applies, oldest first: the step just above the
 * cursor plus, when it carries a group, the contiguous steps above it.
 */
export function redoSteps(
  mapId: string,
  db: Database = metadataDb(),
): HistoryStep[] {
  const cursor = cursorOf(mapId, db);
  const heads = db
    .prepare(
      `SELECT ${HEAD} FROM map_history WHERE map_id = ? AND seq > ?
       ORDER BY seq ASC LIMIT ?`,
    )
    .all(mapId, cursor, HISTORY_CAP) as StepHead[];
  return withImages(takeGroup(heads), db);
}

function takeGroup(heads: StepHead[]): StepHead[] {
  if (heads.length === 0) return [];
  const steps = [heads[0]];
  if (heads[0].group_id) {
    for (let i = 1; i < heads.length; i++) {
      if (heads[i].group_id !== heads[0].group_id || heads[i].author_id !== heads[0].author_id ||
        Math.abs(heads[i].seq - heads[i - 1].seq) !== 1) break;
      steps.push(heads[i]);
    }
  }
  return steps;
}

/** The named steps, whole. */
function withImages(heads: StepHead[], db: Database): HistoryStep[] {
  const images = db.prepare(`SELECT before, after FROM map_history WHERE id = ?`);
  return heads.map((head) =>
    stepFromRow({ ...head, ...(images.get(head.id) as Pick<StepRow, "before" | "after">) }));
}

/** Move the cursor after applying steps: below them (undo) or onto the
 * last of them (redo). */
export function setHistoryCursor(
  mapId: string,
  seq: number,
  db: Database = metadataDb(),
): void {
  db.prepare(`UPDATE maps SET history_cursor = ? WHERE id = ?`).run(seq, mapId);
}

/**
 * Remove every step that targeted one layer (the sketch cascade is not
 * undoable — owner-targeting steps leave the timeline so replay can
 * neither restore nor error on destroyed state). Availability and
 * traversal compare by seq value, so a cursor left pointing into a
 * purged gap stays coherent; unrelated steps survive untouched.
 */
export function purgeTargetSteps(
  mapId: string,
  targetId: string,
  db: Database = metadataDb(),
): void {
  db.prepare(
    `DELETE FROM map_history
     WHERE map_id = ? AND scope = 'layer' AND target_id = ?`,
  ).run(mapId, targetId);
}

/**
 * Remove the steps of the shapes drawn into one layer when that layer leaves
 * its map: there is nothing left for them to change. The steps of a drawn
 * table that is deleted need no call, they are children of its row.
 */
export function purgeShapeSteps(
  mapId: string,
  layerId: string,
  db: Database = metadataDb(),
): void {
  db.prepare(
    `DELETE FROM map_history
     WHERE map_id = ? AND scope = 'shape' AND target_id = ?`,
  ).run(mapId, layerId);
}

/**
 * Remove the steps of one drawn shape, from whatever map's history holds
 * them: the shape was changed without one, so the forms they hold are not the
 * ones before and after it any more, and putting one back would overwrite
 * that change for good. The steps of other shapes stay.
 */
export function purgeShape(
  tableId: string,
  featureId: string,
  db: Database = metadataDb(),
): void {
  db.prepare(
    `DELETE FROM map_history
     WHERE table_id = ? AND json_extract(COALESCE(after, before), '$.id') = ?`,
  ).run(tableId, featureId);
}

/**
 * Remove every step whose recorded images reference an id (review): a
 * map-scoped widget image that still names a cascaded owner would, on
 * redo, resurrect an orphan bound to destroyed state. The id is a UUID,
 * so a substring match cannot collide with unrelated data. Deliberately
 * coarse — a step that carries the destroyed owner is not "unrelated
 * history", and dropping it is what keeps replay unable to restore or
 * target what no longer exists.
 */
export function purgeStepsReferencing(
  mapId: string,
  id: string,
  db: Database = metadataDb(),
): void {
  db.prepare(
    `DELETE FROM map_history
     WHERE map_id = ? AND (before LIKE ? OR after LIKE ?)`,
  ).run(mapId, `%${id}%`, `%${id}%`);
}

export function historyAvailability(
  mapId: string,
  db: Database = metadataDb(),
): HistoryAvailability {
  const cursor = cursorOf(mapId, db);
  const under = db
    .prepare(
      `SELECT 1 FROM map_history WHERE map_id = ? AND seq <= ? LIMIT 1`,
    )
    .get(mapId, cursor);
  const over = db
    .prepare(`SELECT 1 FROM map_history WHERE map_id = ? AND seq > ? LIMIT 1`)
    .get(mapId, cursor);
  return { canUndo: under !== undefined, canRedo: over !== undefined };
}
