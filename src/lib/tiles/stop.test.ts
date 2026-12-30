import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lstatSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { invalidateTilesForTable } from "@/lib/ingest/refresh";
import { removeLayer } from "@/lib/layer-removal";
import { createLayer } from "@/lib/layer-service";
import { createMap, removeMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { getTileRecord } from "@/lib/metadata/tiles";
import { statementPlaces } from "@/lib/query/statement-places";
import { removeTable } from "@/lib/table-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { datasetInputs } from "@/lib/test-support/tile-evidence";
import { getTableByName } from "@/lib/metadata/tables";
import { privateTileAccess } from "./access";
import { ensureTiles, resetTileBuilds, tileBuildsSettled } from "./build";
import { tileArchivePath, tileScratchDir } from "./paths";

/**
 * Deleting a layer, its map or its table ends the work of preparing it,
 * whatever that work is doing at that moment: the writer is gone, what it
 * wrote is gone, and the next layer in the queue is prepared. Everything here
 * is measured from outside, on the disk and by the process, and every stop
 * comes only after the writer was seen writing.
 */

let dir: string;
let scope: ReturnType<typeof testAccountScope>;
const revision = (id: string) => ({ expectedRevision: readDocumentRevision({ kind: "map", id })!.editRevision });

/** Minutes of writing: far more rows than any test waits for. */
const ENDLESS = "SELECT p.name, r.range AS n, ST_Point(13 + (r.range % 1000) / 1000.0, 52 + (r.range % 997) / 997.0) AS geometry FROM doomed p, range(400000000) r";
const SMALL = (table: string) => `SELECT name, geometry FROM ${table}`;

interface Target { mapId: string; layerId: string; table: string; sql: string; columns: string[] }

async function target(table: string, sql: string, columns: string[]): Promise<Target> {
  const file = path.join(dir, `${table}.csv`);
  await writeFile(file, "name,lon,lat\nzoo,13.33,52.51\nmitte,13.41,52.52\n");
  await ingestFile(scope, file, `${table}.csv`);
  const map = createMap(scope, table);
  const layer = await createLayer(scope, map.id, { name: table, sql: SMALL(table) }, revision(map.id));
  return { mapId: map.id, layerId: layer.id, table, sql, columns };
}

const prepare = (of: Target) => ensureTiles(privateTileAccess(scope, of.layerId), {
  layerId: of.layerId, sql: of.sql, filters: [], geometryColumn: "geometry", columns: of.columns, projection: "",
  inputs: datasetInputs([getTableByName(of.table)!.id]),
});

/** What is on the disk below a folder, for one layer: names and bytes. */
function onDisk(layerId: string, folder = tileScratchDir()): { files: string[]; bytes: number } {
  const files: string[] = [];
  let bytes = 0;
  const walk = (at: string, inside: boolean) => {
    let names: string[];
    try { names = readdirSync(at); } catch { return; }
    for (const name of names) {
      const file = path.join(at, name), own = inside || name.startsWith(layerId);
      let entry: ReturnType<typeof lstatSync>;
      try { entry = lstatSync(file); } catch { continue; }
      if (own) { files.push(file); bytes += entry.isDirectory() ? 0 : entry.size; }
      if (entry.isDirectory()) walk(file, own);
    }
  };
  walk(folder, false);
  return { files, bytes };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const lives = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Resolves once the layer's files were seen growing, twice over. */
async function writing(layerId: string, from = 0): Promise<void> {
  let last = -1, grew = 0;
  await vi.waitFor(() => {
    const { bytes } = onDisk(layerId);
    if (last >= 0 && bytes > last && last > from) grew += 1;
    last = bytes;
    expect(grew).toBeGreaterThanOrEqual(2);
  }, { timeout: 60_000, interval: 40 });
}

/** A tiler that writes to its output until it is stopped where the layer is
 * the doomed one, and where a gate is asked for waits for it. */
async function writingTiler(doomed: string, gated = "") {
  const program = path.join(dir, "writing-tiler"), pids = path.join(dir, "pids"), gate = path.join(dir, "gate");
  await writeFile(pids, "");
  await writeFile(program, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "tippecanoe v0.0-test" >&2; exit 0; fi
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ]; then shift; out="$1"; else input="$1"; fi
  shift
done
echo "$$ $input" >> '${pids}'
case "$input" in
  *${doomed}*) while :; do head -c 200000 /dev/zero >> "$out"; : > "$out-journal"; sleep 0.02; done ;;
  *${gated || "no-such-layer"}*) while [ ! -f '${gate}' ]; do sleep 0.02; done ;;
esac
printf 'PMTiles' > "$out"
`, { mode: 0o755 });
  process.env.DEZFIL_TIPPECANOE = program;
  const runs = async () => (await readFile(pids, "utf8")).trim().split("\n").filter(Boolean).map((line) => ({ pid: Number(line.split(" ")[0]), input: line }));
  return { open: () => writeFile(gate, "go"), runs,
    running: async (layerId: string) => vi.waitFor(async () => {
      const run = (await runs()).find((one) => one.input.includes(layerId));
      expect(run).toBeDefined();
      return run!.pid;
    }, { timeout: 60_000, interval: 20 }) };
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  // Far past what a test waits for, and an end to a build that did not stop.
  process.env.DEZFIL_TILE_BUILD_TIMEOUT_S = "40";
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  scope = testAccountScope();
});
afterEach(async () => {
  await tileBuildsSettled();
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  delete process.env.DEZFIL_DATA_DIR;
  delete process.env.DEZFIL_TIPPECANOE;
  delete process.env.DEZFIL_TILE_BUILD_TIMEOUT_S;
  await rm(dir, { recursive: true, force: true });
}, 60_000);

const DELETING = {
  layer: (of: Target) => removeLayer(scope, of.layerId, revision(of.mapId)),
  map: (of: Target) => removeMap(scope, of.mapId, revision(of.mapId)),
  table: (of: Target) => removeTable(scope, of.table),
} as const;

/** Nothing of the layer is left, nothing can be served, and the one behind it
 * in the queue is prepared, all within ten seconds of the deletion. */
async function endsWithin(since: number, doomed: Target, next: Target): Promise<void> {
  await vi.waitFor(() => expect(onDisk(doomed.layerId, path.dirname(tileScratchDir())).files).toEqual([]), { timeout: 10_000, interval: 50 });
  expect(performance.now() - since).toBeLessThan(10_000);
  await vi.waitFor(() => expect(getTileRecord(next.layerId)?.state).toBe("ready"), { timeout: 20_000, interval: 50 });
  await tileBuildsSettled();
  expect(getTileRecord(doomed.layerId)).toBeNull();
  expect(onDisk(doomed.layerId, path.dirname(tileScratchDir())).files).toEqual([]);
  expect(onDisk(next.layerId, path.dirname(tileScratchDir())).files).toEqual(expect.arrayContaining([tileArchivePath(next.layerId)]));
}

describe.each(["layer", "map", "table"] as const)("deleting the %s", (what) => {
  it("takes its layer out of the queue, and leaves the build before it alone", async () => {
    const first = await target("first", SMALL("first"), ["name"]);
    const doomed = await target("doomed", SMALL("doomed"), ["name"]);
    const next = await target("next", SMALL("next"), ["name"]);
    const tiler = await writingTiler(doomed.layerId, first.layerId);
    for (const one of [first, doomed, next]) expect(prepare(one).state).toBe("building");
    const pid = await tiler.running(first.layerId);
    expect(onDisk(doomed.layerId).files).toEqual([]);

    const since = performance.now();
    await DELETING[what](doomed);
    await sleep(500);
    expect(lives(pid), "the build before it was stopped as well").toBe(true);
    await tiler.open();
    await endsWithin(since, doomed, next);
    expect(getTileRecord(first.layerId)?.state).toBe("ready");
    expect((await tiler.runs()).filter((run) => run.input.includes(doomed.layerId))).toEqual([]);
  }, 60_000);

  it("ends the writing of its rows", async () => {
    const doomed = await target("doomed", ENDLESS, ["name", "n"]);
    const next = await target("next", SMALL("next"), ["name"]);
    await writingTiler(doomed.layerId);
    prepare(doomed); prepare(next);
    await writing(doomed.layerId);

    const since = performance.now();
    await DELETING[what](doomed);
    await endsWithin(since, doomed, next);
    expect(statementPlaces().state()).toEqual({ running: 0, waiting: 0 });
  }, 90_000);

  it("ends the program that cuts its tiles", async () => {
    const doomed = await target("doomed", SMALL("doomed"), ["name"]);
    const next = await target("next", SMALL("next"), ["name"]);
    const tiler = await writingTiler(doomed.layerId);
    prepare(doomed); prepare(next);
    const pid = await tiler.running(doomed.layerId);
    await writing(doomed.layerId, 200_000);
    expect(lives(pid)).toBe(true);

    const since = performance.now();
    await DELETING[what](doomed);
    await endsWithin(since, doomed, next);
    expect(lives(pid)).toBe(false);
  }, 60_000);
});

it("new data under a layer ends the preparation of the old, and the layer is prepared again", async () => {
  const doomed = await target("doomed", ENDLESS, ["name", "n"]);
  await writingTiler("no-such-layer");
  prepare(doomed);
  await writing(doomed.layerId);
  expect(invalidateTilesForTable(scope, "doomed")).toBe(1);
  // Asked for again while the old work is still ending, as an open map does.
  expect(prepare({ ...doomed, sql: SMALL("doomed"), columns: ["name"] }).state).toBe("building");
  const since = performance.now();
  await vi.waitFor(() => expect(getTileRecord(doomed.layerId)?.state).toBe("ready"), { timeout: 20_000, interval: 50 });
  expect(performance.now() - since).toBeLessThan(10_000);
  await tileBuildsSettled();
  expect(onDisk(doomed.layerId).files).toEqual([]);
}, 90_000);
