import { afterEach, beforeEach, expect, it } from "vitest";
import { createLayer } from "@/lib/layer-service";
import { metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { drawnMap, point, type Drawn, type DrawnMap } from "@/lib/test-support/drawn-map";
import { readMapDependencies } from "./map-dependencies";

/**
 * A map can read data that the person who asks does not reach, as a drawing
 * by somebody else that is in no project of theirs. The answer counts it, and
 * says neither its name nor whose it is.
 */

let on: DrawnMap, drawn: Drawn;
const ada = () => testAccountScope(undefined, "ada");
beforeEach(async () => {
  on = await drawnMap();
  await on.draw("ada", point(13));
  drawn = (await on.draw("bob", point(14))).body;
});
afterEach(async () => { await on.close(); });
const outOfTheProject = () => metadataDb().prepare("DELETE FROM project_datasets WHERE table_id = ?").run(drawn.tableId);

it("counts nothing while everything a map reads is in reach", async () => {
  const { datasets, unavailable } = await readMapDependencies(ada(), on.mapId);
  expect([datasets.map(({ qualifiedName }) => qualifiedName), unavailable]).toEqual([["bob.survey_sketch", "survey_sketch"], 0]);
});

it("counts a dataset out of reach once, however many layers read it, and does not name it", async () => {
  await createLayer(ada(), on.mapId, { name: "Again", sql: "SELECT * FROM bob.survey_sketch" }, { expectedRevision: on.revision() });
  outOfTheProject();
  const answer = await readMapDependencies(ada(), on.mapId);
  expect([answer.datasets.map(({ qualifiedName }) => qualifiedName), answer.unavailable]).toEqual([["survey_sketch"], 1]);
  expect(JSON.stringify(answer)).not.toMatch(/bob/i);
  // Whoever drew it still sees it.
  expect((await readMapDependencies(testAccountScope(undefined, "bob"), on.mapId)).unavailable).toBe(0);
});
