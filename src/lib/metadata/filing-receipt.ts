import type { Database } from "better-sqlite3";
import { ApiError } from "@/lib/api/errors";
import type { FilingKind } from "@/lib/auth/reach";
import { metadataDb } from "./db";

/**
 * The receipt of a removal from a project: which thing was taken out of which
 * project, and how often its place had changed by then. Undo sends it back,
 * and it holds only while that count is still the same, so a receipt never
 * files a thing back over a later move.
 *
 * It proves nothing about who sends it and is no permission: whoever undoes is
 * checked as for any filing. It goes only to somebody who may file the thing
 * back, and says nothing they could not read.
 */
export interface Filing {
  kind: FilingKind;
  id: string;
  projectId: string;
}

const COUNTED: Record<FilingKind, string> = {
  map: "SELECT filing_changes AS changes FROM maps WHERE id = @id",
  workflow: "SELECT filing_changes AS changes FROM recipes WHERE id = @id",
  dataset: "SELECT changes FROM dataset_filing_changes WHERE table_id = @id AND project_id = @projectId",
};

/** How often this place has changed: a map's or a workflow's one place, a
 * dataset's place in this project. */
export function filingChanges(kind: FilingKind, id: string, projectId: string, db: Database = metadataDb()): number {
  const row = db.prepare(COUNTED[kind]).get(kind === "dataset" ? { id, projectId } : { id }) as { changes: number } | undefined;
  return row?.changes ?? 0;
}

/** The receipt for a filing as it stands now, inside the transaction that
 * ended it. */
export function filingReceipt({ kind, id, projectId }: Filing, db: Database = metadataDb()): string {
  return Buffer.from(JSON.stringify([kind, id, projectId, filingChanges(kind, id, projectId, db)])).toString("base64url");
}

const KINDS: readonly unknown[] = ["map", "workflow", "dataset"] satisfies FilingKind[];
const named = (value: unknown): value is string => typeof value === "string" && value !== "";

export function readFilingReceipt(value: unknown): Filing & { changes: number } {
  if (typeof value === "string") {
    try {
      const parts = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
      if (Array.isArray(parts) && parts.length === 4) {
        const [kind, id, projectId, changes] = parts as unknown[];
        if (KINDS.includes(kind) && named(id) && named(projectId) && Number.isSafeInteger(changes) && (changes as number) >= 0) {
          return { kind: kind as FilingKind, id, projectId, changes: changes as number };
        }
      }
    } catch { /* Not one of ours. */ }
  }
  throw new ApiError("invalid_request", '"receipt" must be the receipt the removal answered with.', 400);
}
