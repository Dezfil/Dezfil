import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import * as metadata from "@/lib/metadata/db";
import * as reserve from "@/lib/system/storage-reserve";
import { createMap } from "@/lib/map-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { register } from "./instrumentation";

let folder: string;
/** A start leaves its picture service running, which answers to later maps. */
function stopPictures() {
  const key = Symbol.for("dezfil.picture-service");
  (process as typeof process & { [key: symbol]: { stop: () => void } | undefined })[key]?.stop();
  Reflect.deleteProperty(process, key);
}
beforeEach(() => {
  folder = mkdtempSync(path.join(process.env.DEZFIL_DATA_DIR!, "start-"));
  closeMetadataDb(); vi.stubEnv("DEZFIL_DATA_DIR", path.join(folder, "data")); vi.stubEnv("NEXT_RUNTIME", "nodejs");
});
afterEach(() => { stopPictures(); vi.restoreAllMocks(); closeMetadataDb(); vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });

it("writes nothing before it can draw on the storage reserve", async () => {
  const drawn = vi.spyOn(reserve, "startWithReserve").mockResolvedValue();
  await register();
  expect(drawn).toHaveBeenCalledOnce();
  expect(readdirSync(folder), "Put what the start writes into startWithReserve").toEqual([]);
  drawn.mockRestore();
  await register();
  expect(readdirSync(path.join(folder, "data"))).toContain("metadata.sqlite");
});

it("removes what a stopped process left half written before it opens the store", async () => {
  const left = ["tmp/upload/part.csv", "tiles/scratch/export.csv", "engine-spill/duckdb_temp_storage-0.tmp"].map(file => path.join(folder, "data", file));
  for (const file of left) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, "left"); }
  const open = vi.spyOn(metadata, "metadataDb").mockImplementation(() => { throw new Error("the store"); });
  await expect(register()).rejects.toThrow("the store");
  expect(open).toHaveBeenCalledOnce();
  // Making one of the folders anew takes a block as well, so all of them go first.
  expect(left.filter(file => existsSync(path.dirname(file)))).toEqual([]);
});

it("changes nothing in the store when nothing was under way", async () => {
  createMap(testAccountScope(), "One");
  metadataDb().prepare("INSERT OR IGNORE INTO map_pictures (map_id, digest, requested_generation, drawing_changed_at, requested_at, next_attempt_at) SELECT id, 'd', 1, 0, 0, 0 FROM maps").run();
  closeMetadataDb();
  await register();
  expect(metadataDb().prepare("SELECT count(*) AS n FROM map_pictures").get()).toEqual({ n: 1 });
  expect(metadataDb().prepare("SELECT total_changes() AS n").get()).toEqual({ n: 0 });
});
