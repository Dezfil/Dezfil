import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { resetQueryInstance } from "@/lib/duckdb";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { testClient } from "@/lib/mcp/test-client";
import { defaultViz, type LayerViz } from "@/lib/viz";
import type { LayerStyle } from "@/lib/style/style";
import { journeyClient } from "../../scripts/mcp-journey-core.mjs";

/**
 * A layer that becomes icons, arcs or lines starts at a size one can see. It
 * kept the point's radius of 3 and the outline's width of 0, so icons were
 * dots and arcs hairlines. Only a size that nobody has set moves, together
 * with the change of the type.
 */

let dir: string;
let client: Awaited<ReturnType<typeof testClient>>;
let journey: Awaited<ReturnType<typeof journeyClient>>;
const api = async (url: string) => (await dispatchAssistantTestRoute(new Request(`http://localhost:3309${url}`))).json();
beforeAll(async () => {
  await mkdir(".claude", { recursive: true });
  dir = await mkdtemp(`${process.cwd()}/.tmp-starting-sizes-`);
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  closeMetadataDb();
  resetQueryInstance();
  client = await testClient(dispatchAssistantTestRoute);
  journey = await journeyClient(client, api);
});
afterAll(async () => {
  await client?.close();
  closeMetadataDb();
  resetQueryInstance();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const PLACES = "13.0 + i * 0.01 AS lon1, 52.0 AS lat1, 14.0 + i * 0.01 AS lon2, 52.5 AS lat2";
const POINTS = `SELECT i AS n, ${PLACES}, ST_Point(13 + i * 0.01, 52) AS geometry FROM range(0, 20) AS t(i)`;
const PATHS = `SELECT i AS n, ${PLACES}, ST_MakeLine(ST_Point(13 + i * 0.01, 52), ST_Point(13 + i * 0.01, 53)) AS geometry FROM range(0, 20) AS t(i)`;
const OD = { origin: { kind: "lonlat", lon: "lon1", lat: "lat1" }, dest: { kind: "lonlat", lon: "lon2", lat: "lat2" } };
const vizOf = (type: LayerViz["type"]) => ({ ...defaultViz(type), ...(type === "arc" || type === "line" ? OD : {}) });

interface Read { id: string; mapId: string; editRevision: string; style: LayerStyle; viz: LayerViz }
const read = (id: string): Promise<Read> => journey.call("get_layer", { id });
const update = async (id: string, fields: object): Promise<Read> => journey.call("update_layer", { id, expected_revision: (await read(id)).editRevision, ...fields });
async function layer(sql = POINTS, style: Partial<LayerStyle> = {}): Promise<Read> {
  const map = await journey.call("create_map", { name: "Sizes" });
  const made: Read = await journey.call("create_layer", { id: map.id, name: "Places", expected_revision: map.editRevision, sql });
  return Object.keys(style).length ? update(made.id, { style: { ...made.style, ...style } }) : made;
}
const sizes = ({ style }: Read) => [style.pointRadius, style.strokeWidth];

describe("a layer that changes its type", () => {
  it.each<[LayerViz["type"], number[]]>([["icon", [10, 0]], ["arc", [3, 2]], ["line", [3, 2]], ["cluster", [3, 0]], ["hexbin", [3, 0]], ["heatmap", [3, 0]]])(
    "starts as %s at %j", async (type, wanted) => {
      const made = await layer();
      expect(sizes(made)).toEqual([3, 0]);
      expect(sizes(await update(made.id, { viz: vizOf(type) }))).toEqual(wanted);
    });

  it("takes its size and its type back with one step of Undo", async () => {
    const made = await layer();
    await update(made.id, { viz: vizOf("icon") });
    const undone = await journey.call("undo_change", { id: made.mapId, expected_revision: (await read(made.id)).editRevision });
    expect(undone).toBeTruthy();
    const back = await read(made.id);
    expect([back.viz.type, ...sizes(back)]).toEqual(["points", 3, 0]);
  });

  it("keeps a size that somebody set, and one that follows a column", async () => {
    const set = await layer(POINTS, { pointRadius: 5, strokeWidth: 0.5 });
    expect(sizes(await update(set.id, { viz: vizOf("icon") }))).toEqual([5, 0.5]);
    expect(sizes(await update(set.id, { viz: vizOf("arc") }))).toEqual([5, 0.5]);
    const by = { attribute: "n", domain: [0, 19] as [number, number], range: [2, 9] as [number, number] };
    const followed = await layer(POINTS, { pointRadiusBy: by, strokeWidthBy: by });
    const icons = await update(followed.id, { viz: vizOf("icon") });
    expect([...sizes(icons), icons.style.pointRadiusBy]).toEqual([3, 0, by]);
    expect(sizes(await update(followed.id, { viz: vizOf("line") }))).toEqual([3, 0]);
  });

  it("keeps the sizes that are sent with the type", async () => {
    const made = await layer();
    expect(sizes(await update(made.id, { viz: vizOf("icon"), style: made.style }))).toEqual([3, 0]);
  });

  it("goes back to the points it was where nobody touched the size in between", async () => {
    const made = await layer();
    await update(made.id, { viz: vizOf("icon") });
    expect(sizes(await update(made.id, { viz: vizOf("arc") }))).toEqual([3, 2]);
    expect(sizes(await update(made.id, { viz: vizOf("line") }))).toEqual([3, 2]);
    expect(sizes(await update(made.id, { viz: vizOf("points") }))).toEqual([3, 0]);
    const icons = await update(made.id, { viz: vizOf("icon") });
    await update(made.id, { style: { ...icons.style, pointRadius: 14 } });
    expect(sizes(await update(made.id, { viz: vizOf("points") }))).toEqual([14, 0]);
  });

  it("leaves a path's own width alone, also on the way back from arcs", async () => {
    const made = await layer(PATHS);
    expect(made.style.strokeWidth).toBe(2);
    await update(made.id, { viz: vizOf("arc") });
    expect((await update(made.id, { viz: vizOf("points") })).style.strokeWidth).toBe(2);
  });

  it("turns a fill on that is off where the new type draws nothing else, in the same step", async () => {
    const rings = { fillOpacity: 0, strokeWidth: 2 };
    for (const type of ["cluster", "icon"] as const) {
      const made = await layer(POINTS, rings);
      expect((await update(made.id, { viz: vizOf(type) })).style.fillOpacity, type).toBe(0.72);
      await journey.call("undo_change", { id: made.mapId, expected_revision: (await read(made.id)).editRevision });
      const back = await read(made.id);
      expect([back.viz.type, back.style.fillOpacity, back.style.strokeWidth]).toEqual(["points", 0, 2]);
    }
    // Its own color can be what is clear.
    const made = await layer(POINTS), clear = { type: "constant" as const, color: { r: 9, g: 8, b: 7, a: 0 } };
    await update(made.id, { style: { ...made.style, fill: clear, strokeWidth: 2 } });
    const icons = await update(made.id, { viz: vizOf("icon") });
    expect([icons.style.fill, icons.style.fillOpacity]).toEqual([{ type: "constant", color: { r: 9, g: 8, b: 7, a: 1 } }, 0.72]);
  });

  it("leaves a fill alone that is on, however faint, and one that is sent or not needed", async () => {
    const faint = await layer(POINTS, { fillOpacity: 0.02, strokeWidth: 2 });
    expect((await update(faint.id, { viz: vizOf("cluster") })).style.fillOpacity).toBe(0.02);
    const rings = await layer(POINTS, { fillOpacity: 0, strokeWidth: 2 });
    expect((await update(rings.id, { viz: vizOf("cluster"), style: rings.style })).style.fillOpacity).toBe(0);
    const cells = await layer(POINTS, { fillOpacity: 0, strokeWidth: 2 });
    for (const type of ["arc", "hexbin", "heatmap", "points"] as const) expect((await update(cells.id, { viz: vizOf(type) })).style.fillOpacity, type).toBe(0);
  });

  it("goes by what new layers start with on this instance", async () => {
    metadataDb().prepare("INSERT INTO workspace_settings (key, value, updated_at) VALUES ('instance.newLayer.pointRadius', '12', '2026-01-01')").run();
    try {
      const made = await layer();
      expect(made.style.pointRadius).toBe(12);
      expect((await update(made.id, { viz: vizOf("icon") })).style.pointRadius).toBe(12);
    } finally {
      metadataDb().prepare("DELETE FROM workspace_settings WHERE key = 'instance.newLayer.pointRadius'").run();
    }
  });
});
