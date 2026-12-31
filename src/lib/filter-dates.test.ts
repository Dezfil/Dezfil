import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { testClient } from "@/lib/mcp/test-client";
import { journeyClient } from "../../scripts/mcp-journey-core.mjs";

/**
 * A time filter is written only with moments there are. One that names the
 * 31st of February can never be drawn, so it is refused when it is written,
 * and each one that is taken draws. Ends that leave nothing are no such error:
 * the answer is a layer without features.
 */

let dir: string;
let client: Awaited<ReturnType<typeof testClient>>;
let journey: Awaited<ReturnType<typeof journeyClient>>;
let id: string;
const api = async (url: string) => (await dispatchAssistantTestRoute(new Request(`http://localhost:3311${url}`))).json();
beforeAll(async () => {
  await mkdir(".claude", { recursive: true });
  dir = await mkdtemp(`${process.cwd()}/.tmp-filter-dates-`);
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  closeMetadataDb();
  resetQueryInstance();
  client = await testClient(dispatchAssistantTestRoute);
  journey = await journeyClient(client, api);
  const map = await journey.call("create_map", { name: "Dates" });
  // Midnight of sixty days from the first of February 2024, a leap year, drawn
  // as cells: their filters are the engine's to read, and none the browser's.
  id = (await journey.call("create_layer", { id: map.id, name: "Days", expected_revision: map.editRevision,
    sql: "SELECT TIMESTAMP '2024-02-01' + INTERVAL (i) DAY AS seen, ST_Point(13 + i * 0.01, 52) AS geometry FROM range(0, 60) AS t(i)" })).id;
  await journey.call("update_layer", { id, expected_revision: (await read()).editRevision, viz: { type: "hexbin", cellKm: 50, aggregate: { fn: "count" } } });
});
afterAll(async () => {
  await client?.close();
  closeMetadataDb();
  resetQueryInstance();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const read = () => journey.call("get_layer", { id });
const write = async (min: string | null, max: string | null) =>
  journey.call("update_layer", { id, expected_revision: (await read()).editRevision, filters: [{ field: "seen", kind: "timerange", min, max }] });

describe("the dates of a time filter", () => {
  it.each<[string | null, string | null, number]>([
    [null, null, 60],
    ["2024-02-29", null, 32],
    ["2024-02-29", "2024-02-29", 1],
    ["2024-02-29T00:00:01", "2024-03-02 00:00:00.000001", 2],
    ["2024-02-28T24:00", "2024-02-29T24:00:00", 2],
    // The first is after the last: a true answer, and nothing in it.
    ["2024-03-10", "2024-03-01", 0],
  ])("from %s to %s are taken, and draw %i days", async (min, max, days) => {
    await write(min, max);
    const answer = await api(`/api/layers/${id}/render`);
    expect(answer.ok, JSON.stringify(answer.error)).toBe(true);
    const cells: { properties: { count: number } }[] = answer.geojson.features;
    expect(cells.reduce((sum, cell) => sum + cell.properties.count, 0)).toBe(days);
  });

  it.each([["2025-02-31", null], [null, "2023-02-29"], ["2024-04-31T08:30:00", null], ["2024-13-01", null], [null, "2024-02-29T25:00"], ["2024-02-29T08:60", null], ["2024-02-29T23:59:60", null]])(
    "from %s to %s are refused by name, and the filters stay", async (min, max) => {
      const before = (await read()).filters;
      await expect(write(min, max)).rejects.toThrow(new RegExp(`${min ?? max}.* does not exist`));
      expect((await read()).filters).toEqual(before);
    });
});
