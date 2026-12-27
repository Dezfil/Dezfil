import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap, updateMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import type { MapRecord } from "@/lib/metadata/maps";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { publicationViewsForTests } from "./publication-resolution";
import { getPublishedView, publishMap, resetPublishCache } from "./publish-service";

/**
 * How long the server keeps a published view in its memory: for the freshness
 * bound, no longer because nobody asks for that map again, and less long where
 * all that is kept would take too much.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string, ada: AccountScope, map: MapRecord, token: string;
const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
const read = () => getPublishedView(token, Date.now());

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "held-view-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); resetPublishCache();
  ada = testAccountScope(undefined, "ada");
  const file = path.join(directory, "roads.csv");
  await writeFile(file, "kind,lon,lat\na,1,2\n");
  await ingestFile(ada, file, "roads.csv");
  map = createMap(ada, "Survey");
  await createLayer(ada, map.id, { name: "Roads", sql: "SELECT * FROM roads" }, revision());
  token = publishMap(ada, map.id, {}, revision()).token;
  // The clock is the test's from here on: no time of a query's own is under way.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(async () => {
  vi.useRealTimers();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

it("lets a view go when its time is over, though nobody asks for the map again", async () => {
  await read();
  vi.advanceTimersByTime(25_000);
  expect(publicationViewsForTests()).toEqual([token]);
  vi.advanceTimersByTime(5_000);
  expect(publicationViewsForTests()).toEqual([]);
});

it("keeps the view that took another's place for all of its own time", async () => {
  await read();
  vi.advanceTimersByTime(20_000);
  updateMap(ada, map.id, { name: "Harbour" }, revision());
  expect((await read())?.name).toBe("Harbour");
  vi.advanceTimersByTime(20_000);
  expect(publicationViewsForTests()).toEqual([token]);
  vi.advanceTimersByTime(10_000);
  expect(publicationViewsForTests()).toEqual([]);
});

it("does not let a view go at once where it may be held for months", async () => {
  vi.stubEnv("DEZFIL_PUBLISH_FRESHNESS_S", "9999999");
  await read();
  vi.advanceTimersByTime(60_000);
  expect(publicationViewsForTests()).toEqual([token]);
});

it("lets the oldest views go where all together would take too much, and keeps the newest in any case", async () => {
  const others: string[] = [];
  for (const name of ["Second", "Third"]) {
    const other = createMap(ada, name), now = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: other.id })?.editRevision });
    await createLayer(ada, other.id, { name: "Roads", sql: "SELECT * FROM roads" }, now());
    others.push(publishMap(ada, other.id, {}, now()).token);
  }
  const [second, third] = others, one = JSON.stringify(await read()).length;
  resetPublishCache();
  // Room for two of the three, and then for less than one.
  vi.stubEnv("DEZFIL_QUERY_MEMORY_MB", String(4 * 2.5 * one / 1_000_000));
  for (const each of [token, second, third]) await getPublishedView(each, Date.now());
  expect(publicationViewsForTests()).toEqual([second, third]);
  vi.stubEnv("DEZFIL_QUERY_MEMORY_MB", String(one / 1_000_000));
  await read();
  expect(publicationViewsForTests()).toEqual([token]);
});
