import type { Database } from "better-sqlite3";
import { statSync } from "node:fs";
import { readStorageState } from "@/lib/system/storage-state";
import { compactMetadataStore } from "./account-compaction.mjs";
import { withBusyTimeout } from "./busy";

/**
 * What is deleted from the metadata store leaves its files. SQLite by itself
 * only marks the place as free, so the text of a deleted map stands in the
 * file, and in every copy of it, until something else is written there.
 *
 * Three parts: every connection that writes overwrites what it frees; a store
 * that was written without that is rewritten once, at a start; and the log
 * beside the store, which keeps the text of earlier writes, is emptied within
 * a minute of a change and as the process ends.
 */

/** In the file's header: nothing was ever freed here without being
 * overwritten. A file without it, an older one or one out of an older backup,
 * may hold what was deleted from it. */
const OVERWRITTEN = 0x44657a66;
const EVERY = 60_000;

/** Belongs on each connection before its first write: the setting is the
 * connection's, not the file's. */
export function overwriteDeleted(db: Database): void {
  db.pragma("secure_delete = ON");
  if (!db.prepare("SELECT 1 FROM sqlite_master LIMIT 1").get()) db.pragma(`application_id = ${OVERWRITTEN}`);
}

/** Rewrites a store that may hold older leftovers, once. Before anything is
 * served, since nothing else reaches the store meanwhile. The rewrite takes
 * room for a second and a third copy; without it, or beside another process
 * at the store, it waits for the next start, and the app goes on. */
export function rewriteOnce(db: Database, free: () => number = () => { const { free, threshold } = readStorageState(); return free - threshold; }): "clean" | "rewritten" | "waits" {
  if (db.pragma("application_id", { simple: true }) === OVERWRITTEN) return "clean";
  const size = statSync(db.name).size;
  if (free() < 2 * size) {
    console.warn(`[metadata] What was deleted before this version may still stand in metadata.sqlite. Removing it takes ${Math.ceil(2 * size / 1e6)} MB of free disk space, and a start does it once they are there.`);
    return "waits";
  }
  try {
    compactMetadataStore(db);
    db.pragma(`application_id = ${OVERWRITTEN}`);
    return "rewritten";
  } catch (error) {
    console.warn("[metadata] What was deleted before this version may still stand in metadata.sqlite. The next start tries again to remove it:", error);
    return "waits";
  }
}

const emptied = new WeakMap<Database, string>();
/** Another text once this connection or any other wrote to the store. */
const changes = (db: Database) => `${db.prepare("SELECT total_changes()").pluck().get()}:${db.pragma("data_version", { simple: true })}`;

/** Moves the log into the store and cuts it to nothing, where anything was
 * written since the last time. It waits for nobody: beside a reader the log
 * stays for the next pass. */
export function emptyLog(db: Database): boolean {
  if (!db.open || db.inTransaction) return false;
  const now = changes(db);
  if (emptied.get(db) === now) return true;
  const [{ busy }] = withBusyTimeout(db, 0, () => db.pragma("wal_checkpoint(TRUNCATE)")) as [{ busy: number }];
  if (busy) return false;
  emptied.set(db, now);
  return true;
}

const key = Symbol.for("dezfil.metadata-log");
const host = process as typeof process & { [key]?: ReturnType<typeof setInterval> };

/** Now, every minute, and as the process ends, for the copy that is made of a
 * stopped instance. `store` gives the open store, or null. */
export function startEmptyingLog(store: () => Database | null): void {
  const pass = () => {
    try { const db = store(); if (db) emptyLog(db); }
    catch (error) { console.warn("[metadata] The database's log could not be emptied and is tried again later:", error); }
  };
  pass();
  if (host[key]) return;
  host[key] = setInterval(pass, EVERY).unref();
  process.once("exit", pass);
}
