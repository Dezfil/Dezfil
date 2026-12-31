import { createHash } from "node:crypto";
import type { DuckDBConnection } from "@duckdb/node-api";
import { metadataDb } from "@/lib/metadata/db";
import { recordedInputs, type ArtifactInputs } from "@/lib/query/evaluation-inputs";
import { mountPlanOf } from "@/lib/query/mount-plan";

/**
 * Which state of a drawn table somebody saw. Every change of a drawing writes
 * a new file under a name of its own, so a state has one name and no other
 * state ever gets it, also where an undo and a redo bring the same shapes
 * back. The version is made from that name and does not tell it.
 */
export interface DrawingVersion {
  tableId: string;
  version: string;
}
/** A change of a drawing: the state it made, and the one it changed, which is
 * null for a drawing's first shape. */
export interface DrawingChange extends DrawingVersion {
  previous: string | null;
}

const versionOf = (file: string) => createHash("sha256").update(file).digest("base64url").slice(0, 22);

export function drawingVersion({ id, file }: { id: string; file: string }): DrawingVersion {
  return { tableId: id, version: versionOf(file) };
}

export function drawingChange(now: { id: string; file: string }, was: { file: string } | null): DrawingChange {
  return { ...drawingVersion(now), previous: was && versionOf(was.file) };
}

/** The drawings an evaluation read, each in the state it read. */
export function drawingsRead(conn: DuckDBConnection): DrawingVersion[] {
  const drawn = new Set(mountPlanOf(conn)?.namespace.datasets.filter(({ source }) => source === "sketch").map(({ id }) => id));
  return recordedInputs(conn).datasets.filter(({ id }) => drawn.has(id)).map(drawingVersion);
}

/** Whether every drawing among what was read is still in the state it was read
 * in. A drawing that is gone is no longer one, and is judged by who may read it. */
export function drawingsStand(inputs: ArtifactInputs): boolean {
  const drawing = metadataDb().prepare("SELECT file FROM data_tables WHERE id = ? AND source = 'sketch'");
  return inputs.datasets.every(({ id, file }) => {
    const now = drawing.get(id) as { file: string } | undefined;
    return !now || now.file === file;
  });
}
