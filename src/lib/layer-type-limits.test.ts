import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { closeMetadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { testClient } from "@/lib/mcp/test-client";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { defaultViz, type LayerFilter, type LayerViz } from "@/lib/viz";
import { journeyClient } from "../../scripts/mcp-journey-core.mjs";

/**
 * A layer's render answer says which types the layer is too large for, under
 * whatever type it is drawn now, and each type it names is refused when it is
 * asked for, where one it leaves out draws. Seeded defects: an answer that
 * speaks for what is drawn, so that fifty points drawn as four cells pass as
 * four, and one that counts the points a range filter hides, which leaves no
 * filter that brings the types back.
 */

const CAP = 20;
const EVERY = ["arc", "line", "cluster", "icon", "heatmap"];
let dir: string;
let client: Awaited<ReturnType<typeof testClient>>;
let journey: Awaited<ReturnType<typeof journeyClient>>;
const api = async (url: string) =>
  (await dispatchAssistantTestRoute(new Request(`http://localhost:3308${url}`))).json();

beforeAll(async () => {
  await mkdir(".claude", { recursive: true });
  dir = await mkdtemp(`${process.cwd()}/.tmp-layer-type-limits-`);
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", String(CAP));
  closeMetadataDb();
  resetQueryInstance();
  client = await testClient(dispatchAssistantTestRoute);
  journey = await journeyClient(client, api);
});
afterAll(async () => {
  await client?.close();
  await tileBuildsSettled();
  closeMetadataDb();
  resetQueryInstance();
  resetTileBuilds();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

/** Fifty points in a small square, each with a second place a degree east. */
const SQL = `SELECT i AS n, i % 5 AS part, 13 + (i % 10) * 1e-2 AS lon_from, 52 + (i // 10) * 1e-2 AS lat_from,
  14 + (i % 10) * 1e-2 AS lon_to, 52 + (i // 10) * 1e-2 AS lat_to,
  ST_Point(13 + (i % 10) * 1e-2, 52 + (i // 10) * 1e-2) AS geometry FROM range(0, 50) AS t(i)`;
const OD = { origin: { kind: "lonlat", lon: "lon_from", lat: "lat_from" }, dest: { kind: "lonlat", lon: "lon_to", lat: "lat_to" } };
const vizOf = (type: LayerViz["type"]) => ({ ...defaultViz(type), ...(type === "arc" || type === "line" ? OD : {}) });

async function layer(filters: LayerFilter[] = []): Promise<{ id: string }> {
  const map = await journey.call("create_map", { name: "Limits" });
  const made = await journey.call("create_layer", { id: map.id, name: "Points", expected_revision: map.editRevision, sql: SQL });
  if (filters.length) await draw(made, { filters });
  return made;
}
async function draw(l: { id: string }, fields: Record<string, unknown>) {
  const current = await journey.call("get_layer", { id: l.id });
  await journey.call("update_layer", { id: l.id, expected_revision: current.editRevision, ...fields });
  return api(`/api/layers/${l.id}/render`);
}
const as = (l: { id: string }, type: LayerViz["type"]) => draw(l, { viz: vizOf(type) });

describe("the types a layer is too large for", () => {
  it("are named under every type it can be drawn as, and each of them is refused", async () => {
    const l = await layer();
    for (const type of ["points", "hexbin", "grid"] as const) {
      expect((await as(l, type)).tooLargeFor, type).toEqual(EVERY);
    }
    for (const type of EVERY as LayerViz["type"][]) {
      const answer = await as(l, type);
      expect([answer.ok, answer.error?.code, answer.tooLargeFor], type).toEqual([false, "render_cap_exceeded", EVERY]);
    }
  });

  it("are none once a filter leaves few enough, also a range that only the browser applies", async () => {
    const few: LayerFilter[][] = [
      [{ field: "part", kind: "values", values: ["1"] } as LayerFilter],
      [{ field: "n", kind: "range", min: null, max: 9 }],
    ];
    for (const filters of few) {
      const l = await layer(filters);
      for (const type of ["points", "hexbin", ...EVERY] as LayerViz["type"][]) {
        const answer = await as(l, type);
        expect(answer.tooLargeFor, `${filters[0].kind} ${type}`).toBeUndefined();
        if (type !== "points") expect(answer.ok, `${filters[0].kind} ${type}`).toBe(true);
      }
    }
  });

  it("are told by the bytes that every filter leaves, not by those of the layer without its live range", async () => {
    // Fifty points are within one limit and over the other.
    vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "100");
    vi.stubEnv("DEZFIL_RENDER_CAP_BYTES", "6000");
    try {
      const upTo = (max: number): LayerFilter[] => [{ field: "n", kind: "range", min: null, max }];
      for (const [max, wanted] of [[9, undefined], [45, EVERY]] as const) {
        const l = await layer(upTo(max));
        const drawn = await as(l, "points");
        expect([drawn.mode, drawn.tooLargeFor], `up to ${max}`).toEqual(["tiled", wanted]);
        // Asked again, as while the tiles are made, it says the same.
        expect((await api(`/api/layers/${l.id}/render`)).tooLargeFor).toEqual(wanted);
        // A heatmap is named with the others, though it carries no fields and
        // so can fit where they do not.
        for (const type of EVERY.filter((each) => !wanted || each !== "heatmap") as LayerViz["type"][]) {
          const answer = await as(l, type);
          expect([answer.ok, answer.error?.code], `up to ${max} as ${type}`).toEqual(wanted ? [false, "render_bytes_exceeded"] : [true, undefined]);
        }
      }
      // Few enough features to count, and still too many bytes.
      vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", "48");
      const l = await layer(upTo(45));
      expect((await as(l, "points")).tooLargeFor).toEqual(EVERY);
    } finally {
      vi.stubEnv("DEZFIL_RENDER_CAP_FEATURES", String(CAP));
      vi.stubEnv("DEZFIL_RENDER_CAP_BYTES", undefined);
    }
  });
});
