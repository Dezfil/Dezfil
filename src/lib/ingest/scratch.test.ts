import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { registerAccountFile } from "./file-ownership";
import { cleanIngestScratch, ingestScratchDir } from "./scratch";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
});

afterEach(async () => {
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

/** Every ownership record, by name, with its bytes. */
async function ledger(): Promise<Record<string, string>> {
  const owners = path.join(dataDir(), "file-owners");
  const names = await readdir(owners).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [] as string[];
    throw error;
  });
  return Object.fromEntries(await Promise.all(names.sort().map(async (name) => [name, await readFile(path.join(owners, name), "utf8")])));
}

describe("cleanIngestScratch", () => {
  it("removes orphaned scratch files and leaves an empty directory", async () => {
    await mkdir(ingestScratchDir(), { recursive: true });
    await writeFile(path.join(ingestScratchDir(), "orphan-a"), "partial");
    await writeFile(path.join(ingestScratchDir(), "orphan-b.csv"), "partial");
    await cleanIngestScratch();
    await expect(readdir(ingestScratchDir())).resolves.toEqual([]);
  });

  it("never touches the durable Overpass cache", async () => {
    const cache = path.join(dir, "data", "cache", "overpass");
    await mkdir(cache, { recursive: true });
    await writeFile(path.join(cache, "entry.json"), "{}");
    await mkdir(ingestScratchDir(), { recursive: true });
    await writeFile(path.join(ingestScratchDir(), "orphan"), "x");
    await cleanIngestScratch();
    await expect(readdir(cache)).resolves.toEqual(["entry.json"]);
  });

  it("forgets the ownership record of every file it removed, written or not, and no other", async () => {
    // Records outside the scratch stay, their files present or missing:
    // other sweeps answer for them.
    for (const file of ["tables/kept.parquet", "tables/missing.parquet", "exports/missing.zip", "tiles/scratch/export-missing.csv", "profile-pictures/missing.webp"]) {
      registerAccountFile("someone", file);
    }
    await mkdir(path.join(dataDir(), "tables"), { recursive: true });
    await writeFile(path.join(dataDir(), "tables", "kept.parquet"), "kept");
    const before = await ledger();
    // What a stop leaves in the scratch: a received upload, a spatial
    // format's folder, and a download recorded before any of its bytes.
    registerAccountFile("someone", "tmp/upload");
    await writeFile(path.join(ingestScratchDir(), "upload"), "name,lon,lat\nA,1,2\n");
    registerAccountFile("someone", "tmp/extraction", true);
    await mkdir(path.join(ingestScratchDir(), "extraction"));
    await writeFile(path.join(ingestScratchDir(), "extraction", "layer.shp"), "shape");
    registerAccountFile("someone", "tmp/download");
    expect(Object.keys(await ledger())).toHaveLength(Object.keys(before).length + 3);

    await cleanIngestScratch();
    await expect(readdir(ingestScratchDir())).resolves.toEqual([]);
    expect(await ledger()).toEqual(before);
  });

  it("removes no record, and fails, when a record cannot be read", async () => {
    registerAccountFile("someone", "tmp/upload");
    await writeFile(path.join(dataDir(), "file-owners", "unreadable.json"), "interrupted");
    const before = await ledger();
    // The record's own parse, not some other failure on the way.
    await expect(cleanIngestScratch()).rejects.toThrow(SyntaxError);
    expect(await ledger()).toEqual(before);
  });

  it("is safe when the scratch directory does not exist yet", async () => {
    await expect(cleanIngestScratch()).resolves.toBeUndefined();
    await expect(readdir(ingestScratchDir())).resolves.toEqual([]);
  });

  it("runs from the real boot hook", async () => {
    await mkdir(ingestScratchDir(), { recursive: true });
    await writeFile(path.join(ingestScratchDir(), "left-by-a-crash"), "x");
    const cache = path.join(dir, "data", "cache", "overpass");
    await mkdir(cache, { recursive: true });
    await writeFile(path.join(cache, "entry.json"), "{}");

    const previous = process.env.NEXT_RUNTIME;
    process.env.NEXT_RUNTIME = "nodejs";
    try {
      const { register } = await import("@/instrumentation");
      await register();
    } finally {
      if (previous === undefined) delete process.env.NEXT_RUNTIME;
      else process.env.NEXT_RUNTIME = previous;
    }
    await expect(readdir(ingestScratchDir())).resolves.toEqual([]);
    await expect(readdir(cache)).resolves.toEqual(["entry.json"]);
  });
});
