import { fenceStorageWriters } from "@/lib/system/storage-fence";
import { readDocumentRevision as readEditRevision } from "@/lib/metadata/revisions";
import { getLayer as readEditLayer } from "@/lib/metadata/maps";
import { privateTileAccess } from "@/lib/tiles/access";
import { testAccountScope } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { closeMetadataDb } from "@/lib/metadata/db";
import { getTableByName, updateTableData } from "@/lib/metadata/tables";
import { getTileRecord, upsertTileRecord } from "@/lib/metadata/tiles";
import { resetQueryInstance } from "@/lib/duckdb";
import { RemoteConnection } from "@/lib/engine/remote";
import { ingestFile } from "@/lib/ingest/ingest";
import { invalidateTilesForTable } from "@/lib/ingest/refresh";
import { createMap, removeMap, undoChange } from "@/lib/map-service";
import { createLayer } from "@/lib/layer-service";
import { removeLayer } from "@/lib/layer-removal";
import {
  ensureTiles,
  removeTileArtifacts,
  resetTileBuilds,
  sweepTileArchives,
  tileBuildsSettled,
  tileFingerprint,
} from "./build";
import { tileArchivePath } from "./paths";
import { readTile } from "./serve";
import { datasetInputs } from "@/lib/test-support/tile-evidence";
import { NO_INPUTS } from "@/lib/query/evaluation-inputs";

/**
 * Build orchestration: fingerprint freshness, background builds with an
 * atomic swap, failure states that stick per effective query, and artifact
 * lifecycle. All against the real tippecanoe.
 */

let dir: string;
let mapId: string;
let layerId: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
  resetQueryInstance();
  resetTileBuilds();
  const src = path.join(dir, "stations.csv");
  await writeFile(
    src,
    [
      "name,category,lon,lat,riders",
      "alexanderplatz,u,13.410,52.520,900",
      "hackescher,s,13.402,52.523,700",
      "zoo,u,13.330,52.510,500",
      "sudkreuz,s,13.360,52.480,120",
    ].join("\n"),
  );
  await ingestFile(testAccountScope(), src, "stations.csv");
  // Tile records reference real layers (FK) — build against one.
  const map = createMap(testAccountScope(), "m");
  mapId = map.id;
  const layer = await createLayer(testAccountScope(), map.id, { name: "Stations", sql: SQL }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
  layerId = layer.id;
});

afterEach(async () => {
  await tileBuildsSettled();
  closeMetadataDb();
  resetQueryInstance();
  resetTileBuilds();
  delete process.env.DEZFIL_DATA_DIR;
  delete process.env.DEZFIL_TIPPECANOE;
  delete process.env.DEZFIL_TEST_TILER_STARTED;
  delete process.env.DEZFIL_TEST_TILER_RELEASE;
  delete process.env.DEZFIL_TEST_TILER_LOG;
  delete process.env.DEZFIL_TILE_BUILD_TIMEOUT_S;
  await rm(dir, { recursive: true, force: true });
});

const SQL = "SELECT name, category, riders, geometry FROM stations";

function input(filters: unknown[] = []) {
  return {
    layerId,
    sql: SQL,
    filters: filters as [],
    geometryColumn: "geometry",
    columns: ["name", "category", "riders"],
    projection: "",
  };
}

function inputFor(id: string, filters: unknown[] = []) {
  return { ...input(filters), layerId: id };
}

async function gatedTiler() {
  const executable = path.join(dir, "gated-tippecanoe");
  const started = path.join(dir, "tiler-started");
  const release = path.join(dir, "tiler-release");
  const log = path.join(dir, "tiler-log");
  await writeFile(
    executable,
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "tippecanoe v0.0-test" >&2; exit 0; fi
out=""
input=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ]; then shift; out="$1"; else input="$1"; fi
  shift
done
printf '%s\\n' "$input" >> "$DEZFIL_TEST_TILER_LOG"
: > "$out-journal" # The real tiler holds its output as a store with a journal beside it until it ends.
echo $$ > "$DEZFIL_TEST_TILER_STARTED"
while [ ! -f "$DEZFIL_TEST_TILER_RELEASE" ]; do sleep 0.01; done
printf 'PMTiles%s' "$input" > "$out"
rm -f "$out-journal"
`,
    { mode: 0o755 },
  );
  process.env.DEZFIL_TIPPECANOE = executable;
  process.env.DEZFIL_TEST_TILER_STARTED = started;
  process.env.DEZFIL_TEST_TILER_RELEASE = release;
  process.env.DEZFIL_TEST_TILER_LOG = log;
  process.env.DEZFIL_TILE_BUILD_TIMEOUT_S = "2";
  return {
    /** Resolves once the gated tiler has noted its start, however long the
     * build's export takes to reach it on a loaded machine. Fails as soon as
     * every build has settled without that note, so a build that never
     * reached the tiler says so at once rather than waiting out a clock. */
    begun: async () => {
      let settled = false;
      void tileBuildsSettled().then(() => { settled = true; });
      while (!existsSync(started)) {
        if (settled) throw new Error(`every build settled before the gated tiler started; the layer's record: ${JSON.stringify(getTileRecord(layerId))}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    release: () => writeFile(release, "go"),
    log,
  };
}

describe("tile builds", () => {
  it("builds a PMTiles archive in the background and reports ready", async () => {
    const first = ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    expect(first.state).toBe("building");

    await tileBuildsSettled();
    const done = ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    expect(done.state).toBe("ready");
    expect(done.featureCount).toBe(4);

    const archive = tileArchivePath(layerId);
    expect(existsSync(archive)).toBe(true);
    const head = await readFile(archive);
    expect(head.subarray(0, 7).toString("latin1")).toBe("PMTiles");
  });

  it("fingerprint covers SQL, filters, referenced data identity, and the projection — nothing else", () => {
    // The identities come from the evaluation that bound the SQL: here the
    // one dataset it reads, with the artifact it holds when asked.
    const stations = () => datasetInputs([getTableByName("stations")!.id]);
    const base = tileFingerprint(SQL, [], "", stations());
    expect(tileFingerprint(SQL, [], "", stations())).toBe(base); // stable
    // a projection-signature change is a data change for the archive.
    expect(tileFingerprint(SQL, [], '{"override":["name"]}', stations())).not.toBe(base);
    expect(
      tileFingerprint(SQL, [
        { field: "riders", kind: "range", min: 400, max: null },
      ], "", stations()),
    ).not.toBe(base);
    expect(tileFingerprint(`${SQL} LIMIT 3`, [], "", stations())).not.toBe(base);
    // A refreshed table mints a new artifact file, and
    // the fingerprint must see it — data changes always look like changes.
    const table = getTableByName("stations")!;
    updateTableData(
      { name: "stations", id: table.id },
      {
        file: "tables/relocated.parquet",
        geometryColumn: table.geometryColumn,
        geometryType: table.geometryType,
        crsAssumed: table.crsAssumed,
        headerSuspect: false,
        rowCount: table.rowCount,
        importedAt: new Date().toISOString(),
      },
    );
    expect(tileFingerprint(SQL, [], "", stations())).not.toBe(base);
    // A layer on an unrelated table is untouched by that identity change.
    expect(tileFingerprint("SELECT * FROM other_things", [], "", NO_INPUTS)).toBe(
      tileFingerprint("SELECT * FROM other_things", [], "", NO_INPUTS),
    );
  });

  it("numbers a place the same in every tile it is cut into, and adds no field for it", async () => {
    const wide = { ...input(), sql: "SELECT name, category, riders, ST_Buffer(geometry, 16) AS geometry FROM stations" };
    ensureTiles(privateTileAccess(testAccountScope(), layerId), wide);
    await tileBuildsSettled();
    expect(getTileRecord(layerId)!.state).toBe("ready");

    // Circles of 16 degrees around Berlin lie in all of these tiles.
    const numbers = new Map<string, Set<number | undefined>>();
    for (const [x, y] of [[4, 2], [4, 3], [4, 1], [3, 2]]) {
      const bytes = Buffer.from((await readTile(layerId, 3, x, y))!);
      const features = new VectorTile(new PbfReader(bytes[0] === 0x1f ? gunzipSync(bytes) : bytes)).layers.features;
      expect(features.length).toBeGreaterThan(0);
      for (let i = 0; i < features.length; i++) {
        const { id, properties } = features.feature(i);
        expect(Object.keys(properties).sort()).toEqual(["category", "name", "riders"]);
        const name = String(properties.name);
        numbers.set(name, (numbers.get(name) ?? new Set()).add(id));
      }
    }
    expect([...numbers.values()].map((ids) => ids.size)).toEqual([1, 1, 1, 1]);
    expect(new Set([...numbers.values()].flatMap((ids) => [...ids]))).toEqual(new Set([1, 2, 3, 4]));
  });

  it("a ready archive is reused, not rebuilt", async () => {
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await tileBuildsSettled();
    const before = getTileRecord(layerId)!.updatedAt;
    const again = ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    expect(again.state).toBe("ready");
    await tileBuildsSettled();
    expect(getTileRecord(layerId)!.updatedAt).toBe(before);
  });

  it("a filter change re-fingerprints and rebuilds with the filtered result", async () => {
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await tileBuildsSettled();

    const filtered = ensureTiles(privateTileAccess(testAccountScope(), (input([{ field: "riders", kind: "range", min: 400, max: null }])).layerId),
      input([{ field: "riders", kind: "range", min: 400, max: null }]),
    );
    expect(filtered.state).toBe("building");
    await tileBuildsSettled();

    const done = ensureTiles(privateTileAccess(testAccountScope(), (input([{ field: "riders", kind: "range", min: 400, max: null }])).layerId),
      input([{ field: "riders", kind: "range", min: 400, max: null }]),
    );
    expect(done.state).toBe("ready");
    expect(done.featureCount).toBe(3);
  });

  it("a failed build sticks for that effective query and carries a message", async () => {
    process.env.DEZFIL_TIPPECANOE = "/nonexistent/tippecanoe";
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await tileBuildsSettled();

    const failed = ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    expect(failed.state).toBe("failed");
    expect(failed.error).toBeTruthy();
    expect(existsSync(tileArchivePath(layerId))).toBe(false);

    // The same effective query does not retry-storm…
    expect(ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input()).state).toBe("failed");
    // …but a changed one builds again (with the tiler back).
    delete process.env.DEZFIL_TIPPECANOE;
    const changed = ensureTiles(privateTileAccess(testAccountScope(), (input([{ field: "riders", kind: "range", min: 0, max: null }])).layerId),
      input([{ field: "riders", kind: "range", min: 0, max: null }]),
    );
    expect(changed.state).toBe("building");
    await tileBuildsSettled();
  });

  it("an interrupted build (restart) starts over", async () => {
    // A record left in 'building' with no in-process build is a dead build.
    upsertTileRecord({
      layerId,
      state: "building",
      fingerprint: tileFingerprint(SQL, [], "", NO_INPUTS),
      error: null,
      featureCount: null,
      builtAt: null,
    });
    const status = ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    expect(status.state).toBe("building");
    await tileBuildsSettled();
    expect(ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input()).state).toBe("ready");
  });

  it("removeTileArtifacts deletes the archive and the record", async () => {
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await tileBuildsSettled();
    expect(existsSync(tileArchivePath(layerId))).toBe(true);

    await removeTileArtifacts(layerId);
    expect(existsSync(tileArchivePath(layerId))).toBe(false);
    expect(getTileRecord(layerId)).toBeNull();
    closeMetadataDb();
    expect(getTileRecord(layerId)).toBeNull();
  });

  it("edits during a build converge on the newest effective query", async () => {
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    // While that runs, two more edits arrive; the middle one is skipped.
    ensureTiles(privateTileAccess(testAccountScope(), (input([{ field: "riders", kind: "range", min: 100, max: null }])).layerId),
      input([{ field: "riders", kind: "range", min: 100, max: null }]),
    );
    ensureTiles(privateTileAccess(testAccountScope(), (input([{ field: "riders", kind: "range", min: 400, max: null }])).layerId),
      input([{ field: "riders", kind: "range", min: 400, max: null }]),
    );
    await tileBuildsSettled();

    const done = ensureTiles(privateTileAccess(testAccountScope(), (input([{ field: "riders", kind: "range", min: 400, max: null }])).layerId),
      input([{ field: "riders", kind: "range", min: 400, max: null }]),
    );
    expect(done.state).toBe("ready");
    expect(done.featureCount).toBe(3);
  });

  it("fences a layer deletion during active preparation and keeps the queue usable", async () => {
    const gate = await gatedTiler();
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await gate.begun();

    await removeLayer(testAccountScope(), layerId, { expectedRevision: readEditRevision({ kind: "map", id: (readEditLayer(layerId)?.mapId ?? "missing") })?.editRevision });
    await gate.release();
    await tileBuildsSettled();

    expect(existsSync(tileArchivePath(layerId))).toBe(false);
    expect(getTileRecord(layerId)).toBeNull();

    const unrelated = await createLayer(testAccountScope(), mapId, { name: "later", sql: SQL }, { expectedRevision: readEditRevision({ kind: "map", id: mapId })?.editRevision });
    ensureTiles(privateTileAccess(testAccountScope(), (inputFor(unrelated.id)).layerId), inputFor(unrelated.id));
    await tileBuildsSettled();
    expect(getTileRecord(unrelated.id)?.state).toBe("ready");
    expect(existsSync(tileArchivePath(unrelated.id))).toBe(true);
  });

  it("fences every queued and active layer when a map is deleted", async () => {
    const other = await createLayer(testAccountScope(), mapId, { name: "other", sql: SQL }, { expectedRevision: readEditRevision({ kind: "map", id: mapId })?.editRevision });
    const gate = await gatedTiler();
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    ensureTiles(privateTileAccess(testAccountScope(), (inputFor(other.id)).layerId), inputFor(other.id));
    await gate.begun();

    await removeMap(testAccountScope(), mapId, { expectedRevision: readEditRevision({ kind: "map", id: mapId })?.editRevision });
    await gate.release();
    await tileBuildsSettled();

    for (const id of [layerId, other.id]) {
      expect(existsSync(tileArchivePath(id))).toBe(false);
      expect(getTileRecord(id)).toBeNull();
    }
  });

  it("a refresh invalidation fences a build already running", async () => {
    const gate = await gatedTiler();
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await gate.begun();

    // The table under the layer refreshes while the tiler is mid-run: the
    // record goes AND the attempt is fenced, so old-data tiles can never
    // register as ready under the unchanged fingerprint.
    expect(invalidateTilesForTable(testAccountScope(), "stations")).toBe(1);
    await gate.release();
    await tileBuildsSettled();

    expect(getTileRecord(layerId)).toBeNull();
    expect(existsSync(tileArchivePath(layerId))).toBe(false);

    // The next render re-decides freshness with a fresh build.
    expect(ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input()).state).toBe("building");
    await tileBuildsSettled();
    expect(getTileRecord(layerId)?.state).toBe("ready");
    expect(existsSync(tileArchivePath(layerId))).toBe(true);
  });

  it("a data change alone re-decides freshness — a lost invalidation self-heals", async () => {
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await tileBuildsSettled();
    expect(getTileRecord(layerId)?.state).toBe("ready");

    // The refresh's prompt invalidation is lost entirely: only the
    // registry's artifact identity changes, as a committed swap does.
    const table = getTableByName("stations")!;
    await copyFile(
      path.join(process.env.DEZFIL_DATA_DIR!, table.file),
      path.join(process.env.DEZFIL_DATA_DIR!, "tables/relocated.parquet"),
    );
    updateTableData(
      { name: "stations", id: table.id },
      {
        file: "tables/relocated.parquet",
        geometryColumn: table.geometryColumn,
        geometryType: table.geometryType,
        crsAssumed: table.crsAssumed,
        headerSuspect: false,
        rowCount: table.rowCount,
        importedAt: new Date().toISOString(),
      },
    );

    // The stale-ready record no longer reads as fresh; the render rebuilds.
    expect(ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input()).state).toBe("building");
    await tileBuildsSettled();
    expect(getTileRecord(layerId)?.state).toBe("ready");
  });

  it("boot sweep removes recordless archives and keeps authoritative ones", async () => {
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await tileBuildsSettled();
    expect(getTileRecord(layerId)?.state).toBe("ready");

    // A failed unlink after a delete (or a crash) leaves an archive with
    // no record — servable at its old URL, authoritative nowhere.
    await writeFile(tileArchivePath("dead-layer"), "PMTilesdead");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await sweepTileArchives()).toBe(1);
    } finally {
      warn.mockRestore();
    }
    expect(existsSync(tileArchivePath("dead-layer"))).toBe(false);
    expect(existsSync(tileArchivePath(layerId))).toBe(true);
    expect(await sweepTileArchives()).toBe(0);
  });

  it("ends a build at its tile-build timeout though the tiler has exited and a helper still holds its pipes", async () => {
    // The tiler answers its version as usual; a build starts a helper that
    // holds its output pipes for good, and exits at once. It holds off the
    // polite stop until the helper is noted: a stop landing first on a
    // loaded machine would end it before the note, leaving no helper to find.
    const executable = path.join(dir, "helper-tippecanoe");
    const helperPid = path.join(dir, "helper.pid");
    await writeFile(executable, [
      "#!/bin/sh",
      "trap '' TERM",
      'if [ "$1" = "--version" ]; then echo "tippecanoe v0.0-test" >&2; exit 0; fi',
      "sleep 120 &",
      `echo $! > '${helperPid}.tmp' && mv '${helperPid}.tmp' '${helperPid}'`,
      "exit 0",
    ].join("\n") + "\n", { mode: 0o755 });
    process.env.DEZFIL_TIPPECANOE = executable;
    process.env.DEZFIL_TILE_BUILD_TIMEOUT_S = "1";
    try {
      expect(ensureTiles(privateTileAccess(testAccountScope(), layerId), input()).state).toBe("building");
      await vi.waitFor(() => expect(existsSync(helperPid)).toBe(true), { timeout: 10_000 });
      const settled = await Promise.race([tileBuildsSettled().then(() => "settled" as const),
        new Promise(resolve => setTimeout(resolve, 8_000)).then(() => "still building" as const)]);
      expect(settled, "the build waited on the helper past its timeout").toBe("settled");
      expect(ensureTiles(privateTileAccess(testAccountScope(), layerId), input())).toMatchObject({ state: "failed", error: expect.stringMatching(/^Preparing this layer for the map took longer than \d+ seconds?\./) });
      expect(existsSync(tileArchivePath(layerId))).toBe(false);
    } finally {
      const pid = existsSync(helperPid) ? Number(await readFile(helperPid, "utf8")) : 0;
      if (Number.isInteger(pid) && pid > 1) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
    }
  });

  it("undo restoration starts a fresh attempt instead of adopting deleted work", async () => {
    const gate = await gatedTiler();
    ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input());
    await gate.begun();

    await removeLayer(testAccountScope(), layerId, { expectedRevision: readEditRevision({ kind: "map", id: (readEditLayer(layerId)?.mapId ?? "missing") })?.editRevision });
    await undoChange(testAccountScope(), mapId, { expectedRevision: readEditRevision({ kind: "map", id: mapId })?.editRevision });
    expect(ensureTiles(privateTileAccess(testAccountScope(), (input()).layerId), input()).state).toBe("building");

    await gate.release();
    await tileBuildsSettled();

    expect(getTileRecord(layerId)?.state).toBe("ready");
    expect(existsSync(tileArchivePath(layerId))).toBe(true);
    const attempts = (await readFile(gate.log, "utf8")).trim().split("\n");
    expect(attempts).toHaveLength(2);
    expect(new Set(attempts).size).toBe(2);
  });
});

describe("an engine that ends during a build's export", () => {
  const ENDED = { state: "failed", error: expect.stringMatching(/^The query engine stopped/) };
  /** One build whose engine ends as its export begins, with these at work. */
  const build = async (...others: number[]) => {
    const run = RemoteConnection.prototype.run;
    const copy = vi.spyOn(RemoteConnection.prototype, "run").mockImplementation(function (this: RemoteConnection, ...args) {
      if (!String(args[0]).startsWith("COPY")) return run.apply(this, args);
      copy.mockRestore();
      const { engine, id } = this as unknown as { id: number; engine: { finish(reason: string, at: ReadonlySet<number>): void } };
      engine.finish("SIGKILL", new Set([...others, ...(others.includes(-1) ? [] : [id])]));
      return run.apply(this, args);
    });
    const access = privateTileAccess(testAccountScope(), layerId);
    expect(ensureTiles(access, input()).state).toBe("building");
    await tileBuildsSettled();
    return () => ensureTiles(access, input());
  };
  beforeEach(async () => { vi.spyOn(console, "error").mockImplementation(() => {}); await (await gatedTiler()).release(); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
  const inAMinute = () => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });

  it("is the build's failure where the export was alone at work", async () => {
    const look = await build();
    expect(look()).toMatchObject(ENDED);
    inAMinute();
    expect(look()).toMatchObject(ENDED);
  });
  it("is no failure of a build that was only beside it", async () => {
    const look = await build(-1);
    expect(look()).toEqual({ state: "building" });
    await tileBuildsSettled();
    expect(look().state).toBe("ready");
  });
  it("is its failure for a minute where it was one of several", async () => {
    const look = await build(-2);
    expect(look()).toMatchObject(ENDED);
    inAMinute();
    expect(look()).toEqual({ state: "building" });
    await tileBuildsSettled();
    expect(look().state).toBe("ready");
  });
});

it("the storage fence ends the tiler and settles its scratch before recovery", async () => {
  const tiler = await gatedTiler();
  const access = privateTileAccess(testAccountScope(), layerId);
  ensureTiles(access, input());
  await tiler.begun();
  const pid = Number(await readFile(process.env.DEZFIL_TEST_TILER_STARTED!, "utf8"));
  const fence = await fenceStorageWriters();
  try {
    expect(fence.overdue).toBe(0);
    expect(() => process.kill(pid, 0)).toThrow();
    expect(await readdir(path.join(dir, "data", "tiles", "scratch"))).toEqual([]);
    expect(ensureTiles(access, input())).toMatchObject({ state: "failed", error: expect.stringContaining("storage is full") });
  } finally { fence.release(); await tiler.release(); }
});
