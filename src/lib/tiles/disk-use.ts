import { execFile } from "node:child_process";
import type { BigIntStats } from "node:fs";
import { lstat, readdir, stat } from "node:fs/promises";
import path from "node:path";

/**
 * How much of the disk one folder's work takes, with what a program at work
 * in it holds and no longer has a name for. The tiler takes the name off
 * each of its temporary files as soon as it has opened it, so a look at the
 * folder alone misses most of what it writes: the system's list of the
 * program's open files has them. That list is `/proc` on Linux; a Mac, where
 * the app is developed, is asked through `lsof`.
 */
export async function bytesOnDisk(folder: string, program?: number): Promise<number> {
  // By their number on the disk, so that a file opened twice counts once.
  const sizes = new Map<string, number>();
  await named(folder, sizes);
  if (program !== undefined) await (process.platform === "linux" ? unnamedByProc : unnamedByLsof)(program, sizes);
  return [...sizes.values()].reduce((sum, size) => sum + size, 0);
}

/** A file with holes takes less than its length, and a small one, kept
 * beside its name by the file system, no block at all. */
const add = (file: BigIntStats, sizes: Map<string, number>) =>
  sizes.set(`${file.dev}:${file.ino}`, Number(file.blocks > 0n ? file.blocks * 512n : file.size));

/** A file or a program may go while it is being looked at. */
async function unlessGone<T>(asked: Promise<T>, otherwise: T): Promise<T> {
  try { return await asked; }
  catch (error) {
    if (["ENOENT", "ESRCH", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return otherwise;
    throw error;
  }
}

async function named(folder: string, sizes: Map<string, number>): Promise<void> {
  for (const entry of await unlessGone(readdir(folder, { withFileTypes: true }), [])) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) { await named(file, sizes); continue; }
    const found = await unlessGone(lstat(file, { bigint: true }), null);
    if (found) add(found, sizes);
  }
}

async function unnamedByProc(program: number, sizes: Map<string, number>): Promise<void> {
  const open = `/proc/${program}/fd`;
  for (const name of await unlessGone(readdir(open), [])) {
    const found = await unlessGone(stat(path.join(open, name), { bigint: true }), null);
    if (found?.isFile() && found.nlink === 0n) add(found, sizes);
  }
}

/** `lsof` answers a line for each fact about an open file that has no name
 * any more: `f` begins one, `t` is its type, `s` its size, `i` its number. */
function unnamedByLsof(program: number, sizes: Map<string, number>): Promise<void> {
  return new Promise((resolve) => {
    execFile("lsof", ["-a", "-p", String(program), "+L1", "-F", "ftsi"], { timeout: 5_000 }, (_, answer) => {
      for (const file of String(answer).split(/^f/m).slice(1)) {
        const fact = (letter: string) => new RegExp(`^${letter}(.*)$`, "m").exec(file)?.[1];
        if (fact("t") === "REG") sizes.set(`unnamed:${fact("i")}`, Number(fact("s")) || 0);
      }
      resolve();
    });
  });
}
