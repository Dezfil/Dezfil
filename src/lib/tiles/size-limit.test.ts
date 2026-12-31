import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { getTileRecord } from "@/lib/metadata/tiles";
import { testAccountScope } from "@/lib/test-support/accounts";
import { privateTileAccess } from "./access";
import { ensureTiles, resetTileBuilds, tileBuildsSettled } from "./build";
import { tileArchivePath, tileScratchDir } from "./paths";

/**
 * The disk one layer's preparation may take. How much it had is measured
 * here from outside: the files on the disk, and for what a program writes
 * into a file whose name it has removed, that program's own count.
 */

const MB = 1024 * 1024;
let dir: string, scope: ReturnType<typeof testAccountScope>, layers: string[];

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  process.env.DEZFIL_TILE_BUILD_TIMEOUT_S = "40";
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  scope = testAccountScope();
  const file = path.join(dir, "places.csv");
  await writeFile(file, "name,lon,lat\nzoo,13.33,52.51\nmitte,13.41,52.52\n");
  await ingestFile(scope, file, "places.csv");
  const map = createMap(scope, "m");
  layers = [];
  for (const name of ["large", "next"]) {
    const expectedRevision = readDocumentRevision({ kind: "map", id: map.id })!.editRevision;
    layers.push((await createLayer(scope, map.id, { name, sql: "SELECT name, geometry FROM places" }, { expectedRevision })).id);
  }
});
afterEach(async () => {
  for (const timer of looking.splice(0)) clearInterval(timer);
  await tileBuildsSettled();
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  for (const name of ["DEZFIL_DATA_DIR", "DEZFIL_TIPPECANOE", "DEZFIL_TILE_BUILD_TIMEOUT_S", "DEZFIL_TILE_BUILD_MAX_MB"]) delete process.env[name];
  await rm(dir, { recursive: true, force: true });
}, 90_000);

const prepare = (layerId: string, sql = "SELECT name, geometry FROM places", columns = ["name"]) =>
  ensureTiles(privateTileAccess(scope, layerId), { layerId, sql, filters: [], geometryColumn: "geometry", columns, projection: "" });
const rows = (count: number) => `SELECT p.name, r.range AS n, ST_Point(13 + (r.range % 1000) / 1000.0, 52 + (r.range % 997) / 997.0) AS geometry FROM places p, range(${count / 2}) r`;

const scratch = () => { try { return readdirSync(tileScratchDir()); } catch { return []; } };
/** The bytes of every file below a folder. */
function lengths(folder: string): number {
  let bytes = 0;
  try {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      try { bytes += entry.isDirectory() ? lengths(file) : lstatSync(file).size; } catch { /* gone meanwhile */ }
    }
  } catch { /* gone meanwhile */ }
  return bytes;
}

const looking: ReturnType<typeof setInterval>[] = [];
/** Looks at the disk many times a second until stopped: the most there ever
 * was, and how fast it grew at its fastest, over one second. */
function measured(besides: () => number = () => 0) {
  const looks: { at: number; bytes: number }[] = [];
  const look = () => looks.push({ at: performance.now(), bytes: lengths(tileScratchDir()) + besides() });
  const timer = setInterval(look, 10);
  looking.push(timer);
  return () => {
    clearInterval(timer);
    const most = Math.max(...looks.map((one) => one.bytes));
    const inOneSecond = Math.max(...looks.map((one) => Math.max(...looks.filter((later) => later.at >= one.at && later.at <= one.at + 1_000).map((later) => later.bytes)) - one.bytes));
    return { most, inOneSecond, looks: looks.length };
  };
}

/** A tiler that writes `mb` into a file without a name, `everyMs` a megabyte,
 * keeping its own count outside, then leaves a finished archive. */
async function writingTiler(mb: number, everyMs: number) {
  const program = path.join(dir, "writing-tiler"), written = path.join(dir, "written"), runs = path.join(dir, "runs");
  await writeFile(written, "0"); await writeFile(runs, "");
  await writeFile(program, `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path"), args = process.argv.slice(2);
if (args[0] === "--version") { console.error("tippecanoe v0.0-test"); process.exit(0); }
const value = (name) => args[args.indexOf(name) + 1];
fs.appendFileSync(${JSON.stringify(runs)}, args.at(-1) + "\\n");
const temporary = path.join(args.includes("-t") ? value("-t") : require("node:os").tmpdir(), "unnamed." + process.pid);
const file = fs.openSync(temporary, "w+"); fs.unlinkSync(temporary);
const piece = Buffer.alloc(${MB}, 1);
let count = 0;
const write = () => {
  if (count >= ${mb}) { fs.writeFileSync(value("-o"), "PMTiles"); process.exit(0); }
  fs.writeSync(file, piece); count += 1;
  fs.writeFileSync(${JSON.stringify(written)}, String(count * ${MB}));
  ${everyMs ? `setTimeout(write, ${everyMs})` : "write()"};
};
write();
`, { mode: 0o755 });
  process.env.DEZFIL_TIPPECANOE = program;
  return { written: () => Number(readFileSync(written, "utf8")) || 0, runs: () => readFileSync(runs, "utf8").trim().split("\n").filter(Boolean) };
}

const refused = (mb: number) => ({
  state: "failed", errorCode: "tile_build_too_large",
  error: `Preparing this layer takes more than ${mb} MB of disk space. Show fewer rows or columns. Change DEZFIL_TILE_BUILD_MAX_MB and restart to change "Disk space to prepare a layer".`,
});

/** Within a tenth above the limit, or within one second of writing. */
function holds(limit: number, found: ReturnType<ReturnType<typeof measured>>) {
  expect(found.looks).toBeGreaterThan(20);
  expect(found.most, "the limit was never reached, so nothing was tried").toBeGreaterThan(limit * 0.9);
  expect(found.most).toBeLessThanOrEqual(limit + Math.max(limit / 10, found.inOneSecond));
}

describe("a layer that takes more than the limit", () => {
  it("is stopped while its rows are written, says why, and the next one is prepared", async () => {
    process.env.DEZFIL_TILE_BUILD_MAX_MB = "30";
    const tiler = await writingTiler(1, 0), stop = measured();
    const large = () => prepare(layers[0], rows(400_000_000), ["name", "n"]);
    expect(large().state).toBe("building");
    prepare(layers[1]);
    await vi.waitFor(() => expect(large().state).toBe("failed"), { timeout: 35_000, interval: 50 });
    holds(30 * MB, stop());
    expect(large()).toEqual(refused(30));
    await tileBuildsSettled();
    expect(getTileRecord(layers[1])?.state).toBe("ready");
    expect(getTileRecord(layers[0])).toBeNull();
    expect(readdirSync(path.dirname(tileScratchDir())).filter((name) => name.startsWith(layers[0]))).toEqual([]);
    expect(tiler.runs()).toHaveLength(1);
    expect(scratch()).toEqual([]);
  }, 90_000);

  it("is stopped while its tiles are cut, by what the program holds without a name", async () => {
    process.env.DEZFIL_TILE_BUILD_MAX_MB = "40";
    const tiler = await writingTiler(2_000, 15), stop = measured(tiler.written);
    expect(prepare(layers[0]).state).toBe("building");
    await vi.waitFor(() => expect(tiler.written()).toBeGreaterThan(5 * MB), { timeout: 30_000, interval: 10 });
    await vi.waitFor(() => expect(prepare(layers[0]).state).toBe("failed"), { timeout: 35_000, interval: 50 });
    holds(40 * MB, stop());
    expect(prepare(layers[0])).toEqual(refused(40));
    await tileBuildsSettled();
    expect(scratch()).toEqual([]);
  }, 90_000);

  it("is not put in place when it was done between two looks", async () => {
    // The rows alone are over it: the tiler is never started.
    process.env.DEZFIL_TILE_BUILD_MAX_MB = "0.0001";
    const tiler = await writingTiler(1, 0);
    prepare(layers[0]);
    await tileBuildsSettled();
    expect(prepare(layers[0])).toMatchObject({ state: "failed", errorCode: "tile_build_too_large" });
    expect(tiler.runs()).toEqual([]);

    // The rows fit and the finished tiles do not.
    process.env.DEZFIL_TILE_BUILD_MAX_MB = "1";
    await writeFile(process.env.DEZFIL_TIPPECANOE!, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "tippecanoe v0.0-test" >&2; exit 0; fi
while [ "$1" != "-o" ]; do shift; done
head -c 3000000 /dev/urandom > "$2"
`, { mode: 0o755 });
    prepare(layers[1]);
    await tileBuildsSettled();
    expect(prepare(layers[1])).toEqual(refused(1));
    expect(getTileRecord(layers[1])).toBeNull();
    expect(readdirSync(path.dirname(tileScratchDir())).filter((name) => name.endsWith(".pmtiles"))).toEqual([]);
  }, 60_000);

  it("is prepared again as soon as the limit is raised over what it was held to", async () => {
    process.env.DEZFIL_TILE_BUILD_MAX_MB = "0.0001";
    await writingTiler(1, 0);
    prepare(layers[0]);
    await tileBuildsSettled();
    expect(prepare(layers[0]).state).toBe("failed");
    process.env.DEZFIL_TILE_BUILD_MAX_MB = "20";
    expect(prepare(layers[0]).state).toBe("building");
    await tileBuildsSettled();
    expect(prepare(layers[0]).state).toBe("ready");
  }, 60_000);
});

it("counts the temporary files of the tiler itself", async () => {
  // Its rows and its tiles fit by far; its sorting of 300,000 places does not.
  await tilesOf(120, "ready");
  const named = lstatSync(tileArchivePath(layers[1])).size + rowsLength;
  process.env.DEZFIL_TILE_BUILD_MAX_MB = String(Math.ceil(named / MB) + 3);
  await tilesOf(Number(process.env.DEZFIL_TILE_BUILD_MAX_MB), "failed");
  expect(scratch()).toEqual([]);
}, 120_000);

let rowsLength = 0;
async function tilesOf(mb: number, state: "ready" | "failed") {
  process.env.DEZFIL_TILE_BUILD_MAX_MB = String(mb);
  const layerId = layers[state === "ready" ? 1 : 0], ask = () => prepare(layerId, rows(300_000), ["n"]);
  ask();
  const timer = setInterval(() => { rowsLength = Math.max(rowsLength, ...scratch().map((name) => { try { return lstatSync(path.join(tileScratchDir(), name, "layer.geojsonl")).size; } catch { return 0; } })); }, 10);
  await tileBuildsSettled();
  clearInterval(timer);
  expect(ask()).toMatchObject(state === "ready" ? { state } : refused(mb));
}
