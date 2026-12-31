import { afterEach, beforeEach, expect, it } from "vitest";
import { createLayer } from "@/lib/layer-service";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { drawnMap, point, type Drawn, type DrawnMap } from "@/lib/test-support/drawn-map";
import { publicationViewForTests } from "./publication-resolution";
import { getPublishedView, publishMap, resetPublishCache } from "./publish-service";

/**
 * A drawn shape is an edit of its map to whoever draws it, though the map gets
 * no new version by it: the view kept for readers ends with it, as with any
 * other edit, and not with its time.
 */
let on: DrawnMap, drawn: Drawn, token: string;
const read = async () => (await getPublishedView(token, Date.now()))!.layers;
const shapes = async () => (await read()).map(({ render }) => (render as { featureCount: number }).featureCount);

beforeEach(async () => {
  on = await drawnMap();
  resetPublishCache();
  drawn = (await on.draw("ada", point(13))).body;
  token = publishMap(testAccountScope(undefined, "ada"), on.mapId, {}, { expectedRevision: on.revision() }).token;
});
afterEach(async () => { resetPublishCache(); await on.close(); });

it("shows a reader the drawing as it is after each shape, an undo and a deletion", async () => {
  expect(await shapes()).toEqual([1]);
  const { body: { featureId } } = await on.add("ada", drawn.table, point(14));
  expect(await shapes()).toEqual([2]);
  await on.replay("ada", "undo");
  expect(await shapes()).toEqual([1]);
  await on.replay("ada", "redo");
  expect(await shapes()).toEqual([2]);
  await on.erase("ada", drawn.table, featureId);
  expect(await shapes()).toEqual([1]);
});

it("keeps the view where a drawing that it does not show changed", async () => {
  const scope = testAccountScope(undefined, "ada");
  await createLayer(scope, on.mapId, { name: "Center", sql: "SELECT ST_Point(13, 52) AS geom" }, { expectedRevision: readDocumentRevision({ kind: "map", id: on.mapId })!.editRevision });
  await on.removeLayer("ada", drawn.layerId);
  await read();
  const kept = publicationViewForTests(token);
  expect(kept).not.toBeNull();
  // Another map's drawing, by the same person.
  const { createMap } = await import("@/lib/map-service");
  const other = createMap(scope, "Second").id, { table } = (await on.draw("ada", point(13), other)).body;
  await on.add("ada", table, point(14));
  expect(publicationViewForTests(token)).toEqual(kept);
});
