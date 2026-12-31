import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { drawnMap, point, square, type Answer, type Drawn, type DrawnMap } from "@/lib/test-support/drawn-map";

/**
 * A drawn layer can be deleted while its table stays with its drawer, as when
 * somebody else deletes it. Whoever goes on drawing names the layer, and hears
 * that it is gone before anything is stored where no map shows it.
 */

let on: DrawnMap, drawn: Drawn;
beforeEach(async () => {
  on = await drawnMap();
  drawn = (await on.draw("ada", square(13))).body;
});
afterEach(async () => { await on.close(); });

type Refused = Answer<{ error: { code: string; message: string } }>;
const add = (layerId: unknown, address = drawn.tableId) =>
  on.call("ada", on.route.features, { name: address }, "POST", { body: { feature: point(14), layerId } }) as Promise<Refused>;
const move = (layerId: unknown) =>
  on.call("ada", on.route.feature, { name: drawn.tableId, featureId: drawn.featureId }, "PATCH", { body: { vertexIndex: 0, position: [13.01, 52.01], layerId } }) as Promise<Refused>;
const erase = (layerId: string) =>
  on.call("ada", on.route.feature, { name: drawn.tableId, featureId: drawn.featureId }, "DELETE", { query: { layerId } }) as Promise<Refused>;

it("takes a change that names the layer the drawing has", async () => {
  expect([(await add(drawn.layerId)).status, (await move(drawn.layerId)).status, (await erase(drawn.layerId)).status]).toEqual([201, 200, 200]);
  expect((await on.shapes("ada", drawn.table)).map(({ kind }) => kind)).toEqual(["point"]);
});

describe("once somebody else has deleted the layer", () => {
  beforeEach(async () => { expect((await on.removeLayer("bob", drawn.layerId)).status).toBe(200); });

  it.each([["a further shape", () => add(drawn.layerId)], ["a corner", () => move(drawn.layerId)], ["a deletion", () => erase(drawn.layerId)]])("refuses %s and stores nothing", async (_, change) => {
    const before = await on.shapes("ada", drawn.table), refused = await change();
    expect([refused.status, refused.body.error.code]).toEqual([409, "sketch_gone"]);
    expect(refused.body.error.message).toBe('The layer of "survey_sketch" was deleted; nothing was written.');
    expect(await on.shapes("ada", drawn.table)).toEqual(before);
  });

  it("takes a change that names no layer, as before", async () => {
    expect((await on.add("ada", drawn.table, point(14))).status).toBe(201);
  });
});

it("takes no other map's layer for its own, and no number for a layer", async () => {
  const { createMap } = await import("@/lib/map-service");
  const { testAccountScope } = await import("@/lib/test-support/accounts");
  const other = (await on.draw("ada", point(50), createMap(testAccountScope(undefined, "ada"), "Other").id)).body;
  expect((await add(other.layerId)).body.error.code).toBe("sketch_gone");
  expect((await add(7)).body.error).toEqual({ code: "invalid_request", message: "layerId must be a layer's id." });
  expect(await on.shapes("ada", drawn.table)).toHaveLength(1);
});
