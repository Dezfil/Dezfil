import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as add } from "@/app/api/maps/[id]/layers/route";
import { createMap, readMap } from "./map-service";
import * as metadata from "./metadata/db";
import { testAccountRequest, testAccountScope } from "./test-support/accounts";

/**
 * The same table added to a map twice: the list and the legend tell the two
 * layers apart by their names. A page asks for it where it made the name up
 * itself. A name that was typed, or sent by a program, is kept as it came.
 */
vi.mock("./layer-geometry", () => ({ inspectLayerGeometry: async () => ({ geometryType: "POINT" }) }));
let db: Database;
beforeEach(() => { db = metadata.open(":memory:"); vi.spyOn(metadata, "metadataDb").mockReturnValue(db); });
afterEach(() => { vi.restoreAllMocks(); db.close(); });

const ORIGIN = "http://instance.test", sql = "SELECT ST_Point(1, 2) AS geom";
function onAMap() {
  const scope = testAccountScope(db), id = createMap(scope, "Map").id;
  const post = async (body: object) => {
    const headers = { "content-type": "application/json", "X-Edit-Revision": readMap(scope, id).editRevision! };
    const request = new Request(`${ORIGIN}/api/maps/${id}/layers`, { method: "POST", headers, body: JSON.stringify({ sql, ...body }) });
    const answer = await add(testAccountRequest(request, db), { params: Promise.resolve({ id }) });
    return { status: answer.status, body: await answer.json() as { name?: string; error?: { code: string; message: string } } };
  };
  return { post, names: () => readMap(scope, id).layers.map((layer) => layer.name) };
}

it("numbers a name the page made up once a layer of the map has it", async () => {
  const map = onAMap();
  for (let i = 0; i < 3; i++) expect((await map.post({ name: "Roads", distinctName: true })).status).toBe(201);
  expect(map.names()).toEqual(["Roads", "Roads 2", "Roads 3"]);
});

it("keeps a name that was typed or sent, also where a layer has it", async () => {
  const map = onAMap();
  for (const body of [{ name: "Roads" }, { name: "Roads" }, { name: "Roads", distinctName: false }]) await map.post(body);
  expect(map.names()).toEqual(["Roads", "Roads", "Roads"]);
});

it("numbers layers added without a name as well", async () => {
  const map = onAMap();
  for (let i = 0; i < 2; i++) await map.post({ distinctName: true });
  expect(map.names()).toEqual(["Untitled layer", "Untitled layer 2"]);
});

it("refuses a request that says neither yes nor no", async () => {
  const map = onAMap();
  const { status, body } = await map.post({ name: "Roads", distinctName: "yes" });
  expect([status, body.error?.message]).toEqual([400, "distinctName must be true or false."]);
  expect(map.names()).toEqual([]);
});
