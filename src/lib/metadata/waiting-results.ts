import type { Database } from "better-sqlite3";
import type { DataTable } from "./tables";

/**
 * A step's result belongs into the project of its workflow. It cannot get
 * there while its runner may not add to that project, as while the account of
 * the project's owner is deactivated. The dataset then notes that it waits,
 * so that the next run files it. A result that a person took out of the
 * project carries no such note, and no run brings it back.
 */
const WAITS = "waitsForProject";

export const waitsForProject = (table: Pick<DataTable, "sourceParams">): boolean => table.sourceParams?.[WAITS] === true;

export function noteWaiting(tableId: string, db: Database): void {
  db.prepare(`UPDATE data_tables SET source_params = json_set(coalesce(source_params, '{}'), '$.${WAITS}', json('true')) WHERE id = ?`).run(tableId);
}

/** Once it was in a project, where it goes from there is for people to say. */
export function noteFiled(tableId: string, db: Database): void {
  db.prepare(`UPDATE data_tables SET source_params = json_remove(source_params, '$.${WAITS}')
    WHERE id = ? AND json_extract(source_params, '$.${WAITS}') IS NOT NULL`).run(tableId);
}
