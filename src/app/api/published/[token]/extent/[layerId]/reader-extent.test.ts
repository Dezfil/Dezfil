import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { publishedMessage } from "@/lib/api/error-catalogue";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createMap, updateMap } from "@/lib/map-service";
import { createLayer, updateLayer } from "@/lib/layer-service";
import { getPublishedView, publishMap, resetPublishCache } from "@/lib/publish/publish-service";
import { resetRateLimits } from "@/lib/publish/rate-limit";
import { POST } from "./route";

/**
 * The extent of a published layer under the reader's window. Six trips, one a
 * month from January to June, each at its own number of degrees east and
 * north; the author's timeline runs over all of them.
 */

let dir: string;
let token: string;
let mapId: string;
let trips: string;

const at = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: mapId })?.editRevision });
const me = () => testAccountScope();
const change = (values: Parameters<typeof updateLayer>[2]) => updateLayer(me(), trips, values, at());
const pageTimeline = async () => (await getPublishedView(token, Date.now()))?.timeline;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits();
  await writeFile(path.join(dir, "trips.csv"), [
    "id,seen,code,lon,lat",
    ...[1, 2, 3, 4, 5, 6].map((m) => `${m},2024-0${m}-15 12:00:00,x${m},${m},${m}`),
  ].join("\n"));
  await ingestFile(me(), path.join(dir, "trips.csv"), "trips.csv");
  mapId = createMap(me(), "m").id;
  trips = (await createLayer(me(), mapId, { name: "Trips", sql: "SELECT * FROM trips" }, at())).id;
  await change({ filters: [{ field: "seen", kind: "timerange", min: null, max: null }] });
  updateMap(me(), mapId, { timeline: { layerId: trips, field: "seen" } }, at());
  token = publishMap(me(), mapId, {}, at()).token;
});

afterEach(async () => {
  closeMetadataDb(); resetQueryInstance(); resetPublishCache();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function ask(body: unknown) {
  const response = await POST(
    socketRequest(new Request(`http://localhost/api/published/${token}/extent/${trips}`, { method: "POST", body: JSON.stringify(body) })),
    { params: Promise.resolve({ token, layerId: trips }) },
  );
  return { status: response.status, body: await response.json() };
}

const SPRING = { min: "2024-03-01", max: "2024-04-30" };
const whole = { status: 200, body: { kind: "extent", box: [1, 1, 6, 6] } };

describe("the reader's window on a published layer's extent", () => {
  it("frames what the window leaves on the published timeline", async () => {
    expect(await pageTimeline()).not.toBeNull();
    expect(await ask({})).toEqual(whole);
    expect(await ask({ timeline: null })).toEqual(whole);
    expect(await ask({ timeline: SPRING })).toEqual({ status: 200, body: { kind: "extent", box: [3, 3, 4, 4] } });
    expect(await ask({ timeline: { min: "2025-01-01", max: null } })).toEqual({ status: 200, body: { kind: "empty" } });
  });

  it("does nothing on a page without a timeline", async () => {
    await change({ filters: [], publishedFields: ["id"], tooltip: ["id"], popup: ["id"] });
    expect(await pageTimeline()).toBeNull();
    expect(await ask({ timeline: SPRING })).toEqual(whole);
  });

  it("does nothing where the timeline's field no longer holds a time", async () => {
    await change({ sql: "SELECT id, code AS seen, geometry FROM trips" });
    expect(await pageTimeline()).toBeNull();
    expect(await ask({ timeline: SPRING })).toEqual(whole);
  });

  it("refuses a bound that names no moment, and an order that names none", async () => {
    for (const timeline of [{ min: "spring", max: null }, { min: SPRING.max, max: SPRING.min }]) {
      const answer = await ask({ timeline });
      expect(answer.status).toBe(400);
      expect(answer.body.error.code).toBe("invalid_request");
    }
  });

  it("answers a layer whose query fails with the documented sentence", async () => {
    // A stored query can stop working when its dataset is replaced later on.
    metadataDb().prepare("UPDATE layers SET sql = ? WHERE id = ?")
      .run("SELECT id, geometry FROM trips WHERE CAST(code AS INTEGER) > 0", trips);
    resetPublishCache();
    expect(await ask({})).toEqual({
      status: 400, body: { error: { code: "sql_error", message: publishedMessage("sql_error") } },
    });
  });
});
