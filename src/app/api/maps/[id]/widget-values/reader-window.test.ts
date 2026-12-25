import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { getMap } from "@/lib/metadata/maps";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createMap, updateMap } from "@/lib/map-service";
import { createLayer, updateLayer } from "@/lib/layer-service";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import type { WidgetValues } from "@/lib/widget-service";
import { POST } from "./route";

/**
 * The window a signed-in reader leaves a map's timeline at: the cards count
 * what it leaves. Ada's six trips, one a month from January to June, with her
 * timeline stored open from February on; Bob is a viewer of her project, and
 * owns a dataset of the same name with a single trip in March.
 */
const initialDir = process.env.DEZFIL_DATA_DIR!;
const MARCH_AND_APRIL = { min: "2024-03-01T00:00:00", max: "2024-04-30T23:59:59.999" };
let directory: string, mapId: string, trips: string;

const ada = () => testAccountScope(undefined, "ada");
const at = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: mapId })?.editRevision });
const months = (list: number[]) => ["id,kind,seen,code,lon,lat",
  ...list.map((m) => `${m},${m % 2 ? "a" : "b"},2024-0${m}-15 12:00:00,x${m},${m},${m}`)].join("\n");

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "signed-in-window-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
  const tables: Record<string, { id: string }> = {};
  for (const [owner, list] of [["ada", [1, 2, 3, 4, 5, 6]], ["bob", [3]]] as const) {
    const file = path.join(directory, `${owner}.csv`);
    await writeFile(file, months([...list]));
    tables[owner] = await ingestFile(testAccountScope(undefined, owner), file, "trips.csv");
  }
  testAccountScope(undefined, "cyd");
  shareProject("ada", "P", [["bob", "viewer"]], [tables.ada.id]);
  mapId = createMap(ada(), "Trips", "P").id;
  trips = (await createLayer(ada(), mapId, { name: "Trips", sql: "SELECT * FROM trips" }, at())).id;
  await updateLayer(ada(), trips, { filters: [{ field: "seen", kind: "timerange", min: "2024-02-01", max: null }] }, at());
  const card = { layerId: trips, agg: "count" as const, aggField: null, unit: null, note: null, format: null, visible: true };
  updateMap(ada(), mapId, { timeline: { layerId: trips, field: "seen" }, widgets: [
    { ...card, id: "count", type: "formula", title: "Trips", field: null },
    { ...card, id: "kinds", type: "category", title: "Kinds", field: "kind" },
  ] }, at());
});
afterEach(async () => {
  closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
});

async function ask(account: string, body: unknown) {
  const request = testAccountRequest(new Request(`http://instance.test/api/maps/${mapId}/widget-values`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), undefined, account);
  const response = await POST(request, { params: Promise.resolve({ id: mapId }) });
  return { status: response.status, body: await response.json() };
}
async function count(account: string, body: unknown): Promise<unknown> {
  const answer = await ask(account, body);
  expect(answer.status).toBe(200);
  return (answer.body as WidgetValues).widgets.map((w) => ("value" in w ? w.value : "categories" in w ? w.categories.map((c) => c.n) : w));
}

describe("a card of a map opened signed in, under the reader's window", () => {
  it.each(["ada", "bob"])("counts what the window leaves of the map's own data, for %s", async (account) => {
    expect(await count(account, { timeline: MARCH_AND_APRIL })).toEqual([2, [1, 1]]);
    // January is outside the author's window, inside the reader's.
    expect(await count(account, { timeline: { min: null, max: "2024-01-31" } })).toEqual([1, [1]]);
  });

  it("counts as ever without one, and stores nothing", async () => {
    const before = await count("bob", { selections: [] });
    expect(before).toEqual([5, [3, 2]]);
    const stored = JSON.stringify(getMap(mapId)), revision = at();
    await count("bob", { timeline: MARCH_AND_APRIL });
    expect(await count("bob", { timeline: null })).toEqual(before);
    expect([JSON.stringify(getMap(mapId)), at()]).toEqual([stored, revision]);
  });

  it("counts under the window and a selection together", async () => {
    const selections = [{ widgetId: "kinds", kind: "exclude", values: ["a"] }];
    const { body } = await ask("bob", { timeline: MARCH_AND_APRIL, selections });
    expect(body).toMatchObject({ widgets: [{ id: "count", value: 1, baseline: 2 }, { id: "kinds" }], layers: [{ count: 1, total: 2 }] });
  });

  it("follows the timeline of a hidden layer, which stands over the map here", async () => {
    await updateLayer(ada(), trips, { visible: false }, at());
    expect(await count("bob", { timeline: MARCH_AND_APRIL })).toEqual([2, [1, 1]]);
  });

  it.each([
    ["no object", "2024-03-01"],
    ["one end left out", { min: "2024-03-01" }],
    ["a query", { min: "2024-03-01' OR 1=1 --", max: null }],
    ["its end before its beginning", { min: "2024-04-01", max: "2024-03-01" }],
  ])("refuses a window that is no window: %s", async (_name, timeline) => {
    const { status, body } = await ask("ada", { timeline });
    expect([status, body.error.code]).toEqual([400, "invalid_request"]);
    expect(body.error.message).toContain("timeline must be { min, max }");
  });

  it("takes the layer and the field from the map, never from the request", async () => {
    expect(await count("bob", { timeline: { ...MARCH_AND_APRIL, layerId: "other", field: "code" } })).toEqual([2, [1, 1]]);
  });

  it("is passed over on a map without a timeline", async () => {
    updateMap(ada(), mapId, { timeline: null }, at());
    expect(await count("bob", { timeline: MARCH_AND_APRIL })).toEqual([5, [3, 2]]);
  });

  it("is refused to whoever does not reach the map, as any other read of it", async () => {
    const refused = await ask("cyd", { timeline: MARCH_AND_APRIL });
    expect(refused).toEqual(await ask("cyd", {}));
    expect(refused.status).toBe(404);
  });
});
