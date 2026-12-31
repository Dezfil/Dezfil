import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { dataDir } from "@/lib/config";
import { metadataDb } from "@/lib/metadata/db";
import { writeAtomically } from "@/lib/pictures/write-atomically";
import { picturedTable, TABLE_PICTURE_WIDTHS, tableFileKey } from "./shape";

/**
 * The kept pictures of tables. Each is named by all it was drawn from
 * (`tablePictureName`), so a changed table has none, and no list of them is
 * kept: a picture goes with its table's file, with its table's owner, or as
 * the oldest once all together take more than their room.
 */
export const TABLE_PICTURE_FOLDER = "table-pictures";
/** What all kept pictures may take together: some thousand tables' worth. */
export const TABLE_PICTURES_BYTES = 64_000_000;

const folder = () => path.join(dataDir(), TABLE_PICTURE_FOLDER);
const names = async (): Promise<string[]> => readdir(folder()).catch((error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return [];
  throw error;
});

async function removeWhere(goes: (name: string) => boolean): Promise<void> {
  for (const name of await names()) if (goes(name)) await rm(path.join(folder(), name), { force: true });
}

export async function readTablePicture(name: string): Promise<Buffer | null> {
  try { return await readFile(path.join(folder(), name)); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Keeps a picture's sizes. `standing` throws once the table, its data or its
 * owner are no longer what was drawn; it is asked in the same turn as each
 * file takes its place, so that nothing lands behind a removal. */
export async function keepTablePicture(sizes: readonly { name: string; bytes: Uint8Array }[], standing: () => void, room = TABLE_PICTURES_BYTES): Promise<void> {
  await mkdir(folder(), { recursive: true });
  for (const { name, bytes } of sizes) await writeAtomically(path.join(folder(), name), bytes, standing);
  await removeOldest(room);
}

async function removeOldest(room: number): Promise<void> {
  const kept: { file: string; size: number; at: number }[] = [];
  for (const name of await names()) {
    const file = path.join(folder(), name), found = await stat(file).catch(() => null);
    if (found) kept.push({ file, size: found.size, at: found.mtimeMs });
  }
  let total = kept.reduce((sum, { size }) => sum + size, 0);
  for (const { file, size } of kept.sort((a, b) => a.at - b.at)) {
    if (total <= room) return;
    await rm(file, { force: true });
    total -= size;
  }
}

/** The pictures of a table file that is retired: after a change of its data
 * as after its deletion. */
export function removePicturesOfFile(file: string): Promise<void> {
  const key = tableFileKey(file);
  return removeWhere((name) => name.split(".")[1] === key);
}

/** The pictures of these tables, whatever file they were drawn from. */
export function removePicturesOfTables(ids: readonly string[]): Promise<void> {
  return removeWhere((name) => ids.includes(name.split(".")[0]));
}

/** At the start, before any is made: what no table has any longer, what an
 * earlier version made in another width, and what a stopped write left. */
export async function sweepTablePictures(db: Database = metadataDb()): Promise<void> {
  const file = db.prepare("SELECT file FROM data_tables WHERE id = ?").pluck();
  await removeWhere((name) => {
    const table = picturedTable(name);
    return !table || !TABLE_PICTURE_WIDTHS.some((width) => width === table.width) || path.basename((file.get(table.id) as string | undefined) ?? "") !== table.file;
  });
}
