import { afterAll, afterEach, expect, it } from "vitest";
import { EvaluationCancelled } from "@/lib/api/errors";
import { closeMetadataDb } from "@/lib/metadata/db";
import { cardDefinition } from "@/lib/pictures/card";
import { testAccountScope } from "@/lib/test-support/accounts";
import { isolatePictureData } from "@/lib/test-support/picture-data";
import { renderMapImage, renderQueueState, renderTableImage, type RenderDriver } from "./render-image";

/** A table's small picture on the image lane: after every other image, and
 * out of the way of one that comes. No real browser anywhere. */
isolatePictureData();
afterAll(closeMetadataDb);
afterEach(() => { delete process.env.DEZFIL_EXPORT_RENDER_CONCURRENCY; });

const definition = cardDefinition({ lng: 0, lat: 0, zoom: 1 }, "light");
function held() {
  const state = { launched: 0, killed: 0 }, end = Promise.withResolvers<void>();
  const driver: RenderDriver = { launch: async () => {
    state.launched += 1;
    return { render: async () => { await end.promise; return { png: new Uint8Array([1]) }; }, close: async () => {}, kill: () => { state.killed += 1; } };
  } };
  return { state, driver, end: () => end.resolve() };
}
const table = (driver: RenderDriver, standing = () => {}) => renderTableImage(testAccountScope(), {
  url: "http://fixture.test/render/table/a", credential: "fixture", definition, picture: { shapes: {}, sizes: [], quality: 0.9 }, budgetMs: 5_000, standing, driver });
const map = (driver: RenderDriver, background = false) => renderMapImage(testAccountScope(), {
  mapId: "map", definition, credential: "fixture", baseUrl: "http://fixture.test", budgetMs: 5_000, driver, background });
const turn = () => new Promise((resolve) => setTimeout(resolve, 15));

it.each(["1", "4"])("with %s places, is not begun beside an image, a table's picture among them", async (places) => {
  process.env.DEZFIL_EXPORT_RENDER_CONCURRENCY = places;
  for (const begin of [map, table]) {
    const first = held(), second = held(), going = begin(first.driver);
    await turn();
    expect(await table(second.driver)).toBe("busy");
    expect(second.state.launched).toBe(0);
    first.end(); await going;
    expect(renderQueueState()).toEqual({ active: 0, waiting: 0 });
  }
});

it.each([["1", true], ["1", false], ["2", true], ["4", true], ["4", false]])("with %s places, ends at once when an image asks for one (behind the page: %s)", async (places, background) => {
  process.env.DEZFIL_EXPORT_RENDER_CONCURRENCY = places;
  const first = held(), going = table(first.driver).catch((error: unknown) => error), next = held();
  await turn();
  next.end();
  expect(await map(next.driver, background)).toMatchObject({ png: new Uint8Array([1]) });
  expect(await going).toBeInstanceOf(EvaluationCancelled);
  expect(first.state).toEqual({ launched: 1, killed: 1 });
  await turn();
  expect(renderQueueState()).toEqual({ active: 0, waiting: 0 });
});

it("asks whether its table still stands before and after it is drawn", async () => {
  for (const until of [0, 1, 2]) {
    const one = held(); let asked = 0; one.end();
    await expect(table(one.driver, () => { if (asked++ === until) throw new Error("gone"); })).rejects.toThrow();
    expect(one.state.launched).toBe(until === 0 ? 0 : 1);
  }
  expect(renderQueueState()).toEqual({ active: 0, waiting: 0 });
});
