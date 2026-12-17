import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { ownedFileRecords, removeAccountFile } from "./file-ownership";

/** The ingest scratch directory: uploads, downloads and exports in flight. */
export function ingestScratchDir(): string {
  return path.join(dataDir(), "tmp");
}

/**
 * Boot sweep: a SIGKILL or OOM mid-transfer leaves partial files behind,
 * and every writer's own cleanup only covers its own lifetime. At process
 * start no writer is alive in a one-container deployment, so removing
 * everything here is safe. The durable Overpass cache lives under cache/,
 * not here, and is never swept — it shrinks only by its own TTL and budget
 * maintenance.
 *
 * Each owned file here had its ownership record written before its bytes,
 * so a stopped write leaves a record whether or not any byte landed. With
 * the scratch emptied no file under it exists, so no record of one stays.
 * A record that cannot be read stops this before any record goes, as it
 * stops every other reader of the records: it is never guessed at.
 */
export async function cleanIngestScratch(): Promise<void> {
  await rm(ingestScratchDir(), { recursive: true, force: true });
  await mkdir(ingestScratchDir(), { recursive: true });
  for (const record of ownedFileRecords()) {
    if (record.file.split(path.sep)[0] !== "tmp") continue;
    await removeAccountFile(path.join(dataDir(), record.file), { recursive: record.directory });
  }
}
