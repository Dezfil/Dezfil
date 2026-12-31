import { afterEach, beforeEach, expect, it } from "vitest";
import { drawnMap, point, type DrawnMap } from "@/lib/test-support/drawn-map";

/** Each drawing's layer has a name of its own on its map, whoever drew it and
 * whatever its table is called. */
let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { await on.close(); });
const drawn = async (account: string, map?: string) => (await on.draw(account, point(13), map)).body;

it("counts on over a rename of the map, which names the tables anew", async () => {
  const first = await drawn("ada");
  await on.rename("ada", "Harbour");
  const second = await drawn("ada");
  expect([first.table, second.table]).toEqual(["survey_sketch", "harbour_sketch"]);
  expect([first.layerName, second.layerName]).toEqual(["Sketch", "Sketch 2"]);
});

it("counts the drawings of everybody on the map", async () => {
  expect([(await drawn("ada")).layerName, (await drawn("bob")).layerName, (await drawn("ada")).layerName]).toEqual(["Sketch", "Sketch 2", "Sketch 3"]);
});

it("takes the first free name, whatever another map of the same name has", async () => {
  const first = await drawn("ada");
  await drawn("ada");
  await on.removeLayer("ada", first.layerId);
  expect((await drawn("ada")).layerName).toBe("Sketch");
});
