import { socketRequest } from "@/lib/assistant/testing/socket-request";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createMap, updateMap } from "@/lib/map-service";
import { createLayer, updateLayer } from "@/lib/layer-service";
import { publishMap, resetPublishCache } from "@/lib/publish/publish-service";
import { resetRateLimits } from "@/lib/publish/rate-limit";
import type { MapWidget } from "@/lib/widgets";
import type { WidgetValues } from "@/lib/widget-service";
import { movedWindow } from "@/components/viewer/published-window";
import { POST } from "./route";
import { POST as EXTENT } from "../extent/[layerId]/route";

/**
 * The reader's window on a published timeline: the cards count what it
 * leaves. Six trips, one a month from January to June, with fares of 10 to
 * 60; the author stored the timeline open from February on, so five of them
 * count until a reader says otherwise.
 */

let dir: string;
let token: string;
let mapId: string;
let trips: string;
let stops: string;

const card = (over: Partial<MapWidget>): MapWidget => ({
  id: "w", type: "formula", layerId: trips, title: "Card", field: null, agg: "count",
  aggField: null, unit: null, note: null, format: null, visible: true, ...over,
});
const at = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: mapId })?.editRevision });
const me = () => testAccountScope();
const change = (values: Parameters<typeof updateMap>[2]) => updateMap(me(), mapId, values, at());

const cards = () => [
  card({ id: "count" }),
  card({ id: "fares", type: "histogram", field: "fare" }),
  card({ id: "kinds", type: "category", field: "kind" }),
  card({ id: "stops", layerId: stops }),
];

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetRateLimits();
  await writeFile(path.join(dir, "trips.csv"), [
    "id,kind,fare,seen,code,lon,lat",
    ...[1, 2, 3, 4, 5, 6].map((m) => `${m},${m % 2 ? "a" : "b"},${m * 10},2024-0${m}-15 12:00:00,x${m},${m},${m}`),
  ].join("\n"));
  await writeFile(path.join(dir, "stops.csv"), "id,seen,lon,lat\n1,2024-01-15 12:00:00,1,2\n2,2024-06-15 12:00:00,3,4\n");
  await ingestFile(me(), path.join(dir, "trips.csv"), "trips.csv");
  await ingestFile(me(), path.join(dir, "stops.csv"), "stops.csv");
  mapId = createMap(me(), "m").id;
  trips = (await createLayer(me(), mapId, { name: "Trips", sql: "SELECT * FROM trips" }, at())).id;
  stops = (await createLayer(me(), mapId, { name: "Stops", sql: "SELECT * FROM stops" }, at())).id;
  await updateLayer(me(), trips, { filters: [{ field: "seen", kind: "timerange", min: "2024-02-01", max: null }] }, at());
  change({ widgets: cards(), timeline: { layerId: trips, field: "seen" } });
  token = publishMap(me(), mapId, {}, at()).token;
});

afterEach(async () => {
  closeMetadataDb(); resetQueryInstance(); resetPublishCache();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function ask(body: unknown) {
  const response = await POST(
    socketRequest(new Request(`http://localhost/api/published/${token}/widget-values`, { method: "POST", body: JSON.stringify(body) })),
    { params: Promise.resolve({ token }) },
  );
  return { status: response.status, body: await response.json(), response };
}
/** The number on one card, and the histogram's rows in all. */
async function numbers(body: unknown) {
  const answer = await ask(body);
  expect(answer.status).toBe(200);
  const values = answer.body as WidgetValues;
  const of = (id: string) => values.widgets.find((w) => w.id === id) as Record<string, unknown>;
  return {
    count: of("count").value, baseline: of("count").baseline, stops: of("stops").value,
    fares: (of("fares").bins as number[]).reduce((a, b) => a + b, 0),
    kinds: of("kinds").categories,
    layer: values.layers.find((l) => l.layerId === trips),
  };
}

const MARCH_AND_APRIL = { min: "2024-03-01T00:00:00", max: "2024-04-30T23:59:59.999" };

describe("a published card under the reader's window", () => {
  it("counts what the window leaves, on the timeline's layer alone", async () => {
    expect(await numbers({ timeline: MARCH_AND_APRIL })).toEqual({
      count: 2, baseline: 2, stops: 2, fares: 2,
      kinds: [{ value: "a", n: 1 }, { value: "b", n: 1 }],
      layer: { layerId: trips, count: 2, total: 2 },
    });
  });

  it("puts the reader's window in the place of the stored one, never on top of it", async () => {
    // January is outside the author's window, inside the reader's.
    expect((await numbers({ timeline: { min: null, max: "2024-01-31" } })).count).toBe(1);
    expect((await numbers({ timeline: { min: null, max: null } })).count).toBe(6);
  });

  it("counts as ever without one, and leaves the stored window alone", async () => {
    const before = await numbers({ selections: [] });
    expect(before).toMatchObject({ count: 5, stops: 2, fares: 5 });
    await numbers({ timeline: MARCH_AND_APRIL });
    expect(await numbers({ selections: [] })).toEqual(before);
    expect(await numbers({ timeline: null })).toEqual(before);
  });

  it("counts under the window and a selection together", async () => {
    const selections = [{ widgetId: "kinds", kind: "exclude", values: ["a"] }];
    expect(await numbers({ timeline: MARCH_AND_APRIL, selections })).toMatchObject({
      count: 1, baseline: 2, layer: { count: 1, total: 2 },
    });
  });

  it.each([
    ["no object", "2024-03-01"],
    ["a list", ["2024-03-01", "2024-04-01"]],
    ["one end left out", { min: "2024-03-01" }],
    ["a number", { min: 1709251200000, max: null }],
    ["words", { min: "yesterday", max: null }],
    ["a query", { min: "2024-03-01' OR 1=1 --", max: null }],
    ["a day no calendar has", { min: "2024-02-31", max: null }],
    ["an hour no clock has", { min: "2024-02-01T10:75:00", max: null }],
    ["its end before its beginning", { min: "2024-04-01", max: "2024-03-01" }],
  ])("refuses a window that is no window: %s", async (_name, timeline) => {
    const { status, body } = await ask({ timeline });
    expect(status).toBe(400);
    expect(body.error.code).toBe("invalid_request");
    expect(body.error.message).toContain("timeline must be { min, max }");
  });

  it("takes the layer and the field from the publication, never from the request", async () => {
    const named = { ...MARCH_AND_APRIL, layerId: stops, field: "code" };
    expect(await numbers({ timeline: named })).toEqual(await numbers({ timeline: MARCH_AND_APRIL }));
  });

  it("leaves a hidden card without effect", async () => {
    change({ widgets: cards().map((w) => (w.id === "kinds" ? { ...w, visible: false } : w)) });
    const { status, body } = await ask({
      timeline: MARCH_AND_APRIL, selections: [{ widgetId: "kinds", kind: "exclude", values: ["a"] }],
    });
    expect(status).toBe(200);
    const values = body as WidgetValues;
    expect(values.widgets.map((w) => w.id)).not.toContain("kinds");
    expect(values.layers.find((l) => l.layerId === trips)).toEqual({ layerId: trips, count: 2, total: 2 });
  });

  it("is passed over where the page has no timeline to move", async () => {
    const stored = await numbers({});
    // The dock taken off, its layer hidden, its filter gone.
    change({ timeline: null });
    expect(await numbers({ timeline: MARCH_AND_APRIL })).toEqual(stored);
    change({ timeline: { layerId: trips, field: "seen" } });
    await updateLayer(me(), trips, { visible: false }, at());
    expect(await numbers({ timeline: MARCH_AND_APRIL })).toEqual(stored);
    await updateLayer(me(), trips, { visible: true, filters: [] }, at());
    expect((await numbers({ timeline: MARCH_AND_APRIL })).count).toBe(6);
  });

  it("is passed over where the field no longer holds a time, so no reader's bound meets it", async () => {
    await updateLayer(me(), trips, { filters: [{ field: "seen", kind: "timerange", min: null, max: null }] }, at());
    await updateLayer(me(), trips, { sql: "SELECT id, kind, fare, code AS seen, geometry FROM trips" }, at());
    expect((await numbers({ timeline: MARCH_AND_APRIL })).count).toBe(6);
  });

  it("is answered privately, and refused like any other call on a link that has ended", async () => {
    expect((await ask({ timeline: MARCH_AND_APRIL })).response.headers.get("cache-control")).toBe("private, no-store");
    token = "0".repeat(token.length);
    expect((await ask({ timeline: MARCH_AND_APRIL })).status).toBe(404);
  });

  it("is understood as the page writes it, by the cards and by Fit", async () => {
    const page = { layerId: trips, field: "seen", speed: 1, window: { min: "2024-02-01", max: null }, extent: { min: "", max: "" }, bins: [] };
    const timeline = movedWindow(page, [Date.UTC(2024, 2, 15, 12), Date.UTC(2024, 3, 30)]);
    expect((await numbers({ timeline })).count).toBe(2);
    const fit = await EXTENT(
      socketRequest(new Request(`http://localhost/api/published/${token}/extent/${trips}`, { method: "POST", body: JSON.stringify({ timeline }) })),
      { params: Promise.resolve({ token, layerId: trips }) },
    );
    expect(await fit.json()).toEqual({ kind: "extent", box: [3, 3, 4, 4] });
  });
});
