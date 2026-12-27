import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { drawingLine } from "@/lib/publish/drawing-line";
import { testAccountScope } from "@/lib/test-support/accounts";
import { isolatePictureData } from "@/lib/test-support/picture-data";
import { PictureService } from "./service";
import { getPictureState } from "./state";

/** The browser that draws the cards' pictures takes memory beside the published
 * maps that are drawn for readers. */
isolatePictureData();
const scope = testAccountScope();
afterAll(closeMetadataDb);
beforeEach(() => metadataDb().exec("DELETE FROM maps"));
afterEach(() => { vi.restoreAllMocks(); });

async function due() {
  const { id } = createMap(scope, "Harbour"), launches: string[] = [];
  let now = Date.now();
  const service = new PictureService({ now: () => now, available: () => true, baseUrl: "http://fixture.test", run: async ({ mapId }) => { launches.push(mapId); } });
  await service.request(id); now += 5000;
  return { id, launches, service };
}

it("no picture is begun while a published map is drawn, and it is at the next tick after", async () => {
  const { id, launches, service } = await due(), place = drawingLine().stand("a map");
  try {
    await service.tick();
    // Asked for by hand, it waits in the same queue.
    expect(await service.refresh(id)).toMatchObject({ state: "waiting" });
    expect(launches).toEqual([]);
    expect(getPictureState(id)).toMatchObject({ state: "waiting", attemptCount: 0 });
  } finally { place.leave(); }
  await service.tick(); await service.queue.drain();
  expect(launches).toEqual([id]);
});

it.each([[{ drawing: 2, waiting: 0 }, 0], [{ drawing: 0, waiting: 1 }, 0], [{ drawing: 0, waiting: 0 }, 1]])("where the line is %o, %i pictures are begun", async (state, count) => {
  const { launches, service } = await due();
  vi.spyOn(drawingLine(), "state").mockReturnValue(state);
  await service.tick(); await service.queue.drain();
  expect(launches).toHaveLength(count);
});
