import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import * as directory from "@/lib/data-dir";
import { closeMetadataDb, MIGRATIONS, open } from "@/lib/metadata/db";
import { register } from "@/instrumentation";
import { endFailedStart } from "./failed-start";

const said: string[] = [];
let exit: MockInstance<typeof process.exit>, folder: string;
beforeEach(() => {
  // A start that goes through makes a storage reserve: not in the folder other tests share.
  folder = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "failed-start-"));
  closeMetadataDb(); vi.stubEnv("DEZFIL_DATA_DIR", folder);
  said.length = 0; vi.stubEnv("NEXT_RUNTIME", "nodejs"); vi.stubEnv("NODE_ENV", "production");
  for (const level of ["error", "warn", "info", "log"] as const) vi.spyOn(console, level).mockImplementation(line => { said.push(...String(line).split("\n")); });
  exit = vi.spyOn(process, "exit").mockImplementation(code => { throw new Error(`ended with ${code}`); });
});
afterEach(() => { vi.restoreAllMocks(); closeMetadataDb(); vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });

it("ends the process when a start fails, with the cause once, as the log's last line", async () => {
  vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_GENERATION_RESET", "soon");
  await expect(register()).rejects.toThrow("ended with 1");
  const cause = "DEZFIL_EXTERNAL_SIGN_IN_GENERATION_RESET must be a non-negative safe whole number.";
  expect(said.filter(line => line.includes(cause))).toEqual([`[start] Dezfil could not start: ${cause}`]);
  expect(said.at(-1)).toContain(cause);
  expect(said[0], "where it failed, for a report").toMatch(/^\s+at /);
});

it.each([
  [new Error("Data directory /data is not writable", { cause: Object.assign(new Error("EACCES: permission denied, open '/data/probe'"), { code: "EACCES" }) }),
    "Data directory /data is not writable (EACCES: permission denied, open '/data/probe')"],
  [Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" }), "database or disk is full (SQLITE_FULL)"],
  [Object.assign(new Error("EROFS: read-only file system, mkdir '/data/tmp'"), { code: "EROFS" }), "EROFS: read-only file system, mkdir '/data/tmp'"],
  [new Error("dlopen(duckdb.node):\n  Library not loaded\n  Reason: no such file"), "dlopen(duckdb.node): Library not loaded Reason: no such file"],
  ["a thrown text", "a thrown text"],
])("names %s in one line", (error, line) => {
  expect(() => endFailedStart(error)).toThrow("ended with 1");
  expect(said.at(-1)).toBe(`[start] Dezfil could not start: ${line}`);
});

// The app keeps its store in the first journal mode; the second shows that none is set before the refusal.
it.each(["wal", "delete"])("refuses data that a newer version updated and leaves it as it was (journal mode %s)", async journal => {
  const file = path.join(folder, "metadata.sqlite"), store = open(file);
  store.exec("CREATE TABLE from_a_newer_version (note TEXT); INSERT INTO from_a_newer_version VALUES ('kept')");
  store.pragma(`user_version = ${MIGRATIONS.length + 1}`); store.pragma(`journal_mode = ${journal}`); store.close();
  const before = readFileSync(file);
  await expect(register()).rejects.toThrow("ended with 1");
  expect(said.at(-1)).toBe("[start] Dezfil could not start: A newer version of Dezfil updated this data, and this version cannot use it: start the newer version again, or restore the backup from before the upgrade.");
  expect(readFileSync(file).equals(before)).toBe(true);
  expect(readdirSync(folder).filter(name => name.startsWith("metadata.sqlite"))).toEqual(["metadata.sqlite"]);
});

it("lets a slow start finish, however long a step takes", async () => {
  vi.useFakeTimers();
  const step = Promise.withResolvers<void>();
  vi.spyOn(directory, "ensureDataDir").mockReturnValue(step.promise);
  try {
    const started = register();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(exit).not.toHaveBeenCalled();
    step.resolve(); vi.useRealTimers();
    await expect(started).resolves.toBeUndefined();
    expect(exit).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("leaves the development server to the framework, which ends it and shows the source", async () => {
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("DEZFIL_EXTERNAL_SIGN_IN_GENERATION_RESET", "soon");
  await expect(register()).rejects.toThrow("must be a non-negative safe whole number");
  expect(exit).not.toHaveBeenCalled(); expect(said).toEqual([]);
});
