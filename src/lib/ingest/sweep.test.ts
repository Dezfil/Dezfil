import { testAccountScope } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mkdtemp,
  mkdir,
  rm,
  writeFile,
  access,
  readdir,
  readFile,
} from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { insertTable, type DataTable } from "@/lib/metadata/tables";
import { dataDir } from "@/lib/config";
import { registerAccountFile } from "./file-ownership";
import { sweepTableArtifacts } from "./sweep";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
});

afterEach(async () => {
  closeMetadataDb();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

function registered(file: string): DataTable {
  return {
    id: "id-reg",
    name: "parks",
    sourceFilename: "parks.geojson",
    format: "geojson",
    file,
    geometryColumn: "geometry",
    geometryType: "POLYGON",
    crsAssumed: false,
    headerSuspect: false,
    rowCount: 1,
    createdAt: "2026-07-28T00:00:00Z",
    source: "upload",
    sourceParams: null,
    importedAt: null,
  };
}

/** Every ownership record, by name, with its bytes. */
async function ledger(): Promise<Record<string, string>> {
  const owners = path.join(dataDir(), "file-owners");
  const names = await readdir(owners).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [] as string[];
    throw error;
  });
  return Object.fromEntries(await Promise.all(names.sort().map(async (name) => [name, await readFile(path.join(owners, name), "utf8")])));
}

describe("sweepTableArtifacts", () => {
  it("removes and logs unreferenced artifacts, never registered ones; repeat is a no-op", async () => {
    const tables = path.join(dataDir(), "tables");
    await mkdir(tables, { recursive: true });
    await writeFile(path.join(tables, "kept.parquet"), "k");
    await writeFile(path.join(tables, "orphan.parquet"), "o");
    insertTable(testAccountScope(), registered("tables/kept.parquet"));

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await sweepTableArtifacts()).toBe(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("orphan.parquet"),
      );
    } finally {
      warn.mockRestore();
    }
    await expect(
      access(path.join(tables, "kept.parquet")),
    ).resolves.toBeUndefined();
    expect(await readdir(tables)).toEqual(["kept.parquet"]);

    // Idempotent: a second boot finds nothing to do.
    expect(await sweepTableArtifacts()).toBe(0);
  });

  it("is a quiet no-op before anything was ever imported", async () => {
    expect(await sweepTableArtifacts()).toBe(0);
  });

  it("propagates a directory read failure instead of reporting a clean sweep", async () => {
    // The tables path exists but is not a directory: readdir fails with
    // something other than ENOENT, and that must surface through the
    // fail-fast boot hook — never read as "nothing to sweep".
    await mkdir(dataDir(), { recursive: true });
    await writeFile(path.join(dataDir(), "tables"), "not a directory");
    await expect(sweepTableArtifacts()).rejects.toThrow();
  });

  it("forgets the record of each table file it removed or that was never written, and keeps a referenced file's", async () => {
    const scope = testAccountScope();
    const tables = path.join(dataDir(), "tables");
    await mkdir(tables, { recursive: true });
    registerAccountFile(scope.accountId, "tables/kept.parquet");
    await writeFile(path.join(tables, "kept.parquet"), "k");
    insertTable(scope, registered("tables/kept.parquet"));
    // Records outside the table folder stay, their files missing or not:
    // other sweeps answer for them.
    for (const file of ["tmp/missing", "exports/missing.zip", "tiles/scratch/export-missing.csv", "profile-pictures/missing.webp"]) {
      registerAccountFile(scope.accountId, file);
    }
    const before = await ledger();
    registerAccountFile(scope.accountId, "tables/orphan.parquet");
    await writeFile(path.join(tables, "orphan.parquet"), "o");
    registerAccountFile(scope.accountId, "tables/unwritten.parquet");

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await sweepTableArtifacts()).toBe(1);
    } finally {
      warn.mockRestore();
    }
    expect(await readdir(tables)).toEqual(["kept.parquet"]);
    expect(await ledger()).toEqual(before);
  });

  it("forgets the record of a first table write stopped before the folder was made", async () => {
    // Every table writer records its file before it makes the folder.
    registerAccountFile("someone", "tables/first.parquet");
    await expect(access(path.join(dataDir(), "tables"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await sweepTableArtifacts()).toBe(0);
    expect(await ledger()).toEqual({});
  });

  it.each([
    ["is there", true],
    ["was never made", false],
  ])("keeps a referenced dataset's record when its file is absent and the folder %s", async (_label, folder) => {
    const scope = testAccountScope();
    if (folder) await mkdir(path.join(dataDir(), "tables"), { recursive: true });
    else await expect(access(path.join(dataDir(), "tables"))).rejects.toMatchObject({ code: "ENOENT" });
    registerAccountFile(scope.accountId, "tables/referenced.parquet");
    insertTable(scope, registered("tables/referenced.parquet"));
    const before = await ledger();
    registerAccountFile(scope.accountId, "tables/unreferenced.parquet");
    expect(await sweepTableArtifacts()).toBe(0);
    expect(await ledger()).toEqual(before);
  });

  it("removes no record, and fails, when a record cannot be read", async () => {
    await mkdir(path.join(dataDir(), "tables"), { recursive: true });
    registerAccountFile("someone", "tables/unwritten.parquet");
    await writeFile(path.join(dataDir(), "file-owners", "unreadable.json"), "interrupted");
    const before = await ledger();
    // The record's own parse, not some other failure on the way.
    await expect(sweepTableArtifacts()).rejects.toThrow(SyntaxError);
    expect(await ledger()).toEqual(before);
  });
});

describe("the start after a stop cut an import", () => {
  it("leaves the ownership records as they were before the import", async () => {
    const scope = testAccountScope();
    const tables = path.join(dataDir(), "tables");
    const scratch = path.join(dataDir(), "tmp");
    // Before the import: one dataset, its file and its record.
    await mkdir(tables, { recursive: true });
    registerAccountFile(scope.accountId, "tables/kept.parquet");
    await writeFile(path.join(tables, "kept.parquet"), "k");
    insertTable(scope, registered("tables/kept.parquet"));
    const before = await ledger();
    // The import the stop cut: the received upload, a spatial format's
    // scratch folder and the table half written; and an operation's table
    // recorded before any of its bytes.
    registerAccountFile(scope.accountId, "tmp/upload");
    await writeFile(path.join(scratch, "upload"), "name,lon,lat\nA,1,2\n");
    registerAccountFile(scope.accountId, "tmp/extraction", true);
    await mkdir(path.join(scratch, "extraction"));
    await writeFile(path.join(scratch, "extraction", "layer.shp"), "shape");
    registerAccountFile(scope.accountId, "tables/cut.parquet");
    await writeFile(path.join(tables, "cut.parquet"), "partial");
    registerAccountFile(scope.accountId, "tables/unwritten.parquet");
    expect(Object.keys(await ledger())).toHaveLength(5);
    closeMetadataDb();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const previous = process.env.NEXT_RUNTIME;
    process.env.NEXT_RUNTIME = "nodejs";
    try {
      const { register } = await import("@/instrumentation");
      await register();
    } finally {
      warn.mockRestore();
      if (previous === undefined) delete process.env.NEXT_RUNTIME;
      else process.env.NEXT_RUNTIME = previous;
    }
    expect(await readdir(tables)).toEqual(["kept.parquet"]);
    expect(await readdir(scratch)).toEqual([]);
    expect(await ledger()).toEqual(before);
  });
});
