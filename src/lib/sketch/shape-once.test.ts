import { afterEach, beforeEach, expect, it } from "vitest";
import { buildOpenApiDocument } from "@/lib/api/openapi";
import { metadataDb } from "@/lib/metadata/db";
import { drawnMap, point, type Answer, type Drawn, type DrawnMap } from "@/lib/test-support/drawn-map";

/**
 * A page whose answer was lost cannot know whether its shape was stored. It
 * names the shape itself, and sending the same shape again draws it once.
 */

const FIRST = "3f0b6f0e-5a52-4a52-9d11-0d5f0a7f1c01", SECOND = "3f0b6f0e-5a52-4a52-9d11-0d5f0a7f1c02";

let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { await on.close(); });

const begin = (account: string, featureId: unknown, lng: number, revision = on.revision()) =>
  on.call<Drawn>(account, on.route.sketches, { id: on.mapId }, "POST", { body: { feature: point(lng), featureId }, headers: { "X-Edit-Revision": revision } });
const add = (account: string, table: string, featureId: unknown, lng: number) =>
  on.call<Pick<Drawn, "featureId" | "historyStep" | "drawing"> & { rowCount: number }>(account, on.route.features, { name: table }, "POST", { body: { feature: point(lng), featureId } });
const layers = async () => (await on.call<{ layers: { id: string }[] }>("ada", on.route.map, { id: on.mapId }, "GET")).body.layers.map(({ id }) => id);

it("gives a shape the id it was sent with", async () => {
  const drawn = (await begin("ada", FIRST, 13)).body;
  expect(drawn.featureId).toBe(FIRST);
  expect((await add("ada", drawn.table, SECOND, 14)).body.featureId).toBe(SECOND);
  expect((await on.shapes("ada", drawn.table)).map(({ id }) => id)).toEqual([FIRST, SECOND]);
});

it("draws the first shape of a drawing once, however often it is sent", async () => {
  const before = on.revision();
  const [one, two] = await Promise.all([begin("ada", FIRST, 13, before), begin("ada", FIRST, 13, before)]);
  const three = await begin("ada", FIRST, 13, before);
  expect([one.status, two.status, three.status]).toEqual([201, 201, 201]);
  for (const again of [two, three]) expect(again.body).toEqual(one.body);
  expect(await layers()).toEqual([one.body.layerId]);
  expect(await on.shapes("ada", one.body.table)).toHaveLength(1);
  expect(on.steps()).toHaveLength(1);
});

it("answers with the revision the drawing made, so that a change since is still seen", async () => {
  const before = on.revision(), first = (await begin("ada", FIRST, 13, before)).body;
  await on.rename("bob", "Renamed");
  const again = await begin("ada", FIRST, 13, before);
  expect(again.body.editRevision).toBe(first.editRevision);
  expect(again.body.editRevision).not.toBe(on.revision());
});

it("adds a further shape once, and names the step it made", async () => {
  const { table } = (await begin("ada", FIRST, 13)).body;
  const [one, two] = await Promise.all([add("ada", table, SECOND, 14), add("ada", table, SECOND, 14)]);
  expect([one.status, two.status]).toEqual([201, 201]);
  expect(two.body).toMatchObject({ featureId: SECOND, rowCount: 2, historyStep: one.body.historyStep, drawing: { version: one.body.drawing.version } });
  expect(await on.shapes("ada", table)).toHaveLength(2);
  expect(on.steps()).toHaveLength(2);
});

it("knows a shape again whose id comes back in capital letters", async () => {
  const before = on.revision(), drawn = (await begin("ada", FIRST.toUpperCase(), 13, before)).body;
  expect(drawn.featureId).toBe(FIRST);
  expect((await begin("ada", FIRST, 13, before)).body).toEqual(drawn);
  await add("ada", drawn.table, SECOND, 14);
  await add("ada", drawn.table, SECOND.toUpperCase(), 14);
  expect((await on.shapes("ada", drawn.table)).map(({ id }) => id)).toEqual([FIRST, SECOND]);
});

it("is described to programs with everything the drawing's record holds of it", async () => {
  await begin("ada", FIRST, 13);
  const [{ params }] = metadataDb().prepare("SELECT source_params AS params FROM data_tables").all() as { params: string }[];
  const { Table } = buildOpenApiDocument().components.schemas as unknown as { Table: { properties: { sourceParams: { description: string } } } };
  for (const name of Object.keys(JSON.parse(params))) expect(Table.properties.sourceParams.description).toContain(`\`${name}\``);
});

it("keeps one person's shape from standing for another's", async () => {
  const mine = (await begin("ada", FIRST, 13)).body, theirs = (await begin("bob", FIRST, 14)).body;
  expect(theirs.tableId).not.toBe(mine.tableId);
  expect(await layers()).toHaveLength(2);
});

it.each([["a word", "shape"], ["a number", 7], ["nothing", ""]])("refuses %s as an id, and stores nothing", async (_what, featureId) => {
  const refused = await begin("ada", featureId, 13) as Answer<unknown> as Answer<{ error: { code: string; message: string } }>;
  expect(refused.status).toBe(400);
  expect(refused.body.error).toEqual({ code: "invalid_request", message: "featureId must be a UUID." });
  const { table } = (await begin("ada", undefined, 13)).body;
  expect((await add("ada", table, featureId, 14)).status).toBe(400);
  expect(await on.shapes("ada", table)).toHaveLength(1);
});
