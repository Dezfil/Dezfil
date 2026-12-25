import { afterEach, describe, expect, it, vi } from "vitest";
import { copyFileSync, existsSync, rmSync, statSync, truncateSync } from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { StorageWriter, storageWritersState } from "./storage-fence";
import { replenishStorageReserve, startWithReserve, STORAGE_RELEASE_BYTES, STORAGE_RESERVE_BYTES, STORAGE_RESERVE_NAME, withStorageRecovery } from "./storage-reserve";
import { STORAGE_FULL_BYTES } from "./storage-state";
import { placeOf } from "./storage-places";

const full = Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
const file = () => path.join(dataDir(), STORAGE_RESERVE_NAME);
const plenty = () => ({ full: false, free: 4 * STORAGE_FULL_BYTES, total: 8 * STORAGE_FULL_BYTES, threshold: STORAGE_FULL_BYTES });
afterEach(() => { rmSync(file(), { force: true }); rmSync(file() + ".backup", { force: true }); });

it("runs a healthy first attempt while another recovery-class operation waits", async () => {
  const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  const waiting = withStorageRecovery(async () => { entered.resolve(); await finish.promise; });
  await entered.promise;
  let completed = false;
  const other = withStorageRecovery(() => { completed = true; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    expect(completed).toBe(true);
  } finally { finish.resolve(); await Promise.all([waiting, other]); }
});

it("allocates real blocks, survives a backup and restore, and classifies as retained Other", async () => {
  await replenishStorageReserve(plenty);
  expect(statSync(file()).size).toBe(STORAGE_RESERVE_BYTES);
  expect(statSync(file()).blocks * 512).toBeGreaterThanOrEqual(STORAGE_RESERVE_BYTES);
  copyFileSync(file(), file() + ".backup"); rmSync(file()); copyFileSync(file() + ".backup", file());
  await replenishStorageReserve(plenty);
  expect(statSync(file()).size).toBe(STORAGE_RESERVE_BYTES);
  const empty = new Set<string>();
  expect(placeOf([STORAGE_RESERVE_NAME], { tableFiles: empty, tileLayers: empty, templateFiles: empty, pictureFiles: empty, pictureRecords: empty })).toBe("other");
});

it("holds the fence through settlement before releasing a slice and retrying", async () => {
  await replenishStorageReserve(plenty);
  const stopped = Promise.withResolvers<void>();
  const writer = new StorageWriter(error => { expect(error.code).toBe("storage_exhausted"); stopped.resolve(); });
  let calls = 0;
  const recovery = withStorageRecovery(() => {
    calls++;
    if (statSync(file()).size === STORAGE_RESERVE_BYTES) throw full;
    expect(storageWritersState()).toEqual({ fenced: true, live: 0 });
    return "committed";
  });
  await stopped.promise;
  expect(statSync(file()).size).toBe(STORAGE_RESERVE_BYTES);
  writer.close();
  expect(await recovery).toBe("committed");
  expect(calls).toBe(3);
  expect(statSync(file()).size).toBe(STORAGE_RESERVE_BYTES - STORAGE_RELEASE_BYTES);
  expect(storageWritersState().fenced).toBe(false);
  await replenishStorageReserve(plenty);
  expect(statSync(file()).size).toBe(STORAGE_RESERVE_BYTES);
});

it("bounds retries when every slice is exhausted, then permits later recovery", async () => {
  await replenishStorageReserve(plenty);
  let calls = 0;
  await expect(withStorageRecovery(() => { calls++; throw full; })).rejects.toMatchObject({ code: "storage_exhausted", status: 507 });
  expect(calls).toBe(10);
  expect(statSync(file()).size).toBe(0);
  expect(await withStorageRecovery(() => 42)).toBe(42);
});

it("neither refills under the threshold nor spends the reserve on permission errors", async () => {
  await replenishStorageReserve(() => ({ ...plenty(), free: 0, full: true }));
  expect(existsSync(file())).toBe(false);
  await replenishStorageReserve(plenty);
  const permission = Object.assign(new Error("permission"), { code: "EACCES" });
  await expect(withStorageRecovery(() => { throw permission; })).rejects.toBe(permission);
  expect(statSync(file()).size).toBe(STORAGE_RESERVE_BYTES);
});

describe("a start", () => {
  const SLICE = STORAGE_RELEASE_BYTES, held = () => statSync(file()).size;
  /** A volume whose only free bytes are those the reserve gave back. */
  async function start(needs: number, reserve = STORAGE_RESERVE_BYTES, free = 0, refusal = full) {
    await replenishStorageReserve(plenty); truncateSync(file(), reserve);
    const seen: number[] = [], log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = () => Math.max(0, free + reserve - held());
    try {
      await startWithReserve(async () => { seen.push(now()); if (now() < needs) throw refusal; }, () => ({ ...plenty(), free: now() }));
    } finally { said = log.mock.calls.map(([line]) => String(line)); log.mockRestore(); }
    return seen;
  }
  let said: string[] = [];

  it("draws a slice before its first step where nothing is free, and says so", async () => {
    expect(await start(1)).toEqual([SLICE]);
    expect(held()).toBe(STORAGE_RESERVE_BYTES - SLICE);
    expect(said).toEqual(["[storage] The disk is full. The start took space from the reserve: 8 MB free now."]);
    await replenishStorageReserve(plenty);
    expect(held()).toBe(STORAGE_RESERVE_BYTES);
  });
  it("draws one more each time a step finds no room", async () => {
    expect(await start(3 * SLICE)).toEqual([SLICE, 2 * SLICE, 3 * SLICE]);
    expect(held()).toBe(STORAGE_RESERVE_BYTES - 3 * SLICE);
  });
  it("draws on where the file system keeps the first slices for itself", async () => {
    const shared = Object.assign(new Error("disk I/O error"), { code: "SQLITE_IOERR_SHMSIZE" });
    // ext4 fills up its own 16 MB before it gives a program anything.
    expect(await start(1, STORAGE_RESERVE_BYTES, -2 * SLICE, shared)).toEqual([0, 0, SLICE]);
    expect(held()).toBe(STORAGE_RESERVE_BYTES - 3 * SLICE);
    expect(said.map(line => /(\d+) MB free now/.exec(line)?.[1])).toEqual(["0", "0", "8"]);
    // The same code from a disk with room is a broken disk, and takes nothing.
    await expect(start(2 * SLICE, STORAGE_RESERVE_BYTES, SLICE, shared)).rejects.toBe(shared);
    expect(held()).toBe(STORAGE_RESERVE_BYTES);
  });
  it("leaves the reserve alone where there is room, after an earlier start's slice too", async () => {
    expect(await start(1, STORAGE_RESERVE_BYTES, SLICE - 1024 * 1024)).toEqual([SLICE - 1024 * 1024]);
    expect(held()).toBe(STORAGE_RESERVE_BYTES); expect(said).toEqual([]);
  });
  it("draws all of the reserve before it gives up, and says that it is used up", async () => {
    await expect(start(9 * SLICE)).rejects.toBe(full);
    expect(held()).toBe(0);
    expect(said).toHaveLength(9);
    expect(said.at(-1)).toContain("the reserve is used up");
  });
  it("takes what there is of a reserve that was cut in the making", async () => {
    expect(await start(1, 3 * 1024 * 1024 + 17)).toEqual([3 * 1024 * 1024 + 17]);
    expect(held()).toBe(0);
  });
  it("still tries with a reserve that is used up, and fails with the reason", async () => {
    expect(await start(0, 0)).toEqual([0]);
    await expect(start(1, 0)).rejects.toBe(full);
    expect(said.at(-1)).toBe("[storage] The disk is full and the reserve is used up. If Dezfil does not start, free space on the volume and restart it.");
    rmSync(file());
    await expect(startWithReserve(async () => { throw full; }, () => ({ ...plenty(), free: 0 }))).rejects.toBe(full);
  });
  it("ends where a step never finds room though the volume has it, and the reserve is whole again each time", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    let runs = 0;
    const start = async () => {
      if (++runs > 50) return;
      await replenishStorageReserve(plenty);
      throw full;
    };
    await expect(startWithReserve(start, plenty)).rejects.toBe(full);
    expect(runs).toBe(1 + STORAGE_RESERVE_BYTES / SLICE);
    expect(log.mock.calls.join()).not.toContain("the reserve is used up");
    log.mockRestore();
  });
  it("spends nothing on another failure", async () => {
    await replenishStorageReserve(plenty);
    const permission = Object.assign(new Error("permission"), { code: "EACCES" });
    await expect(startWithReserve(async () => { throw permission; }, plenty)).rejects.toBe(permission);
    expect(held()).toBe(STORAGE_RESERVE_BYTES);
  });
});
