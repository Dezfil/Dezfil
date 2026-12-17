import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { listTables } from "@/lib/metadata/tables";
import { templateArtifactsInUse } from "@/lib/templates/artifacts";
import { ownedFileRecords, removeAccountFile } from "./file-ownership";

/**
 * Boot sweep of the artifact directory: an artifact file no registered
 * table references is unreachable by every code path — a stranded refresh
 * loser, an abandoned retirement, a candidate from a process that died
 * mid-build — unless it is the engine's copy of an installed template's
 * data, which is kept while a version needs it. At process start no
 * refresh is in flight, so removing the rest is safe; registered artifacts
 * and the copies an installed template needs, with their ownership
 * records, are untouchable by construction, because the sweep diffs the
 * directory and the records against the registry and the installed
 * versions' records. Removals are logged, and a repeat run is a no-op.
 *
 * Every table writer records a file's ownership before it writes the
 * bytes, and before it makes the directory, so a stopped write leaves a
 * record whether or not its file, or the directory, was ever made. The
 * record of every file under the directory that nothing references goes,
 * after its file; a referenced file's record stays whether or not the file
 * is there. A record that cannot be read stops this before any record
 * goes, as it stops every other reader of the records: it is never guessed
 * at.
 */
export async function sweepTableArtifacts(): Promise<number> {
  const dir = path.join(dataDir(), "tables");
  let entries: string[] = [];
  try {
    entries = await readdir(dir);
  } catch (error) {
    // "Not there yet" means no file to sweep, though records may still name
    // files in it. Any other read failure is unusable storage and must
    // surface through the fail-fast boot hook, not report a clean
    // zero-file sweep.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const registered = new Set(listTables().map((t) => path.basename(t.file)));
  const templates = await templateArtifactsInUse();
  const referenced = (entry: string) => registered.has(entry) || templates.has(entry);
  let removed = 0;
  for (const entry of entries) {
    if (referenced(entry)) continue;
    await rm(path.join(dir, entry), { force: true });
    removed += 1;
    console.warn(`boot sweep: removed unreferenced table artifact ${entry}`);
  }
  for (const record of ownedFileRecords()) {
    const [folder, entry] = record.file.split(path.sep);
    if (folder !== "tables" || referenced(entry)) continue;
    await removeAccountFile(path.join(dataDir(), record.file), { recursive: record.directory });
  }
  return removed;
}
