import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
import { TileBuildTooLarge, watchSize } from "./size-watch";

/**
 * A look at the disk takes a while, and the program it looks at can end
 * meanwhile and take its temporary files along. What an earlier look finds
 * holds against a later one that finds little.
 */

const MB = 1024 * 1024;
/** What the disk answers to a look, and when. */
const disk = vi.hoisted(() => ({ asked: (async () => 0) as (program?: number) => Promise<number> }));
vi.mock("./disk-use", () => ({ bytesOnDisk: (_: string, program?: number) => disk.asked(program) }));

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  process.env.DEZFIL_TILE_BUILD_MAX_MB = "10";
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
});
afterEach(async () => {
  await tileBuildsSettled();
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  for (const name of ["DEZFIL_DATA_DIR", "DEZFIL_TILE_BUILD_MAX_MB", "DEZFIL_TIPPECANOE"]) delete process.env[name];
  await rm(dir, { recursive: true, force: true });
});

it("refuses at the check after a look that is still under way and finds too much", async () => {
  const first = Promise.withResolvers<number>(), stop = vi.fn();
  let looks = 0;
  disk.asked = () => ++looks === 1 ? first.promise : Promise.resolve(1);
  const size = watchSize(dir, stop);
  try {
    await vi.waitFor(() => expect(looks).toBe(1), { timeout: 5_000 });
    const checked = size.check().then(() => "fits", (error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 20));
    first.resolve(11 * MB);
    expect(await checked).toBeInstanceOf(TileBuildTooLarge);
    // And from then on, whatever is left on the disk.
    await expect(size.check()).rejects.toThrow("takes more than 10 MB");
    expect(stop).toHaveBeenCalledTimes(1);
  } finally { size.close(); }
});

it("does not put a layer in place whose tiler was found over the limit as it ended", async () => {
  const scope = testAccountScope(), file = path.join(dir, "places.csv"), tiler = path.join(dir, "tiler");
  await writeFile(file, "name,lon,lat\nzoo,13.33,52.51\nmitte,13.41,52.52\n");
  await ingestFile(scope, file, "places.csv");
  const map = createMap(scope, "m"), { editRevision } = readDocumentRevision({ kind: "map", id: map.id })!;
  const layer = await createLayer(scope, map.id, { name: "l", sql: "SELECT name, geometry FROM places" }, { expectedRevision: editRevision });
  await writeFile(tiler, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "tippecanoe v0.0-test" >&2; exit 0; fi
while [ "$1" != "-o" ]; do shift; done
sleep 1
echo tiles > "$2"
`, { mode: 0o755 });
  process.env.DEZFIL_TIPPECANOE = tiler;
  // The look at the tiler at work comes back once the tiler is gone, and
  // the last one sees the finished files alone.
  const atWork = Promise.withResolvers<number>();
  let lookedAtWork = false;
  disk.asked = async (program) => {
    if (program !== undefined) { lookedAtWork = true; return atWork.promise; }
    if (lookedAtWork) { atWork.resolve(11 * MB); await new Promise((resolve) => setTimeout(resolve, 50)); }
    return 1;
  };
  const ask = () => ensureTiles(privateTileAccess(scope, layer.id), { layerId: layer.id, sql: layer.sql, filters: [], geometryColumn: "geometry", columns: ["name"], projection: "" });
  expect(ask().state).toBe("building");
  // Where nothing asks again after the tiler has ended.
  setTimeout(() => atWork.resolve(11 * MB), 4_000).unref();
  await tileBuildsSettled();
  expect(lookedAtWork).toBe(true);
  expect(ask()).toMatchObject({ state: "failed", errorCode: "tile_build_too_large" });
  expect(getTileRecord(layer.id)).toBeNull();
}, 30_000);
