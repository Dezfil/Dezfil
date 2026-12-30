import { afterEach, beforeEach, expect, it } from "vitest";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { metadataDb } from "@/lib/metadata/db";
import { GET as config } from "@/app/api/config/route";
import { GET } from "@/app/api/imports/start-area/route";

let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

const at = (west: number, south: number) => stored(`SELECT ST_Point(${west} + i, ${south} + i) AS geom FROM range(2) t(i)`, { geometryColumn: "geom", geometryType: "POINT" });
const changed = (id: string, day: string) => metadataDb().prepare("UPDATE data_tables SET imported_at = ? WHERE id = ?").run(`2026-12-${day}T10:00:00.000Z`, id);
async function read(project?: string, actor?: string) {
  const request = new Request(`http://localhost/api/imports/start-area${project === undefined ? "" : `?project=${project}`}`);
  const response = await GET(testAccountRequest(request, undefined, actor));
  return response.ok ? response.json() : [response.status, (await response.json()).error.code];
}

it("answers the account's own data, or a project's, and nothing else", async () => {
  expect(await read()).toEqual({ area: null });
  const berlin = await at(13, 52), newYork = await at(-74, 40);
  changed(berlin.id, "02"); changed(newYork.id, "01");
  await stored("SELECT 1 AS plain");
  expect(await read()).toEqual({ area: [13, 52, 14, 53] });
  changed(newYork.id, "03");
  expect(await read()).toEqual({ area: [-74, 40, -73, 41] });

  // A project counts its own datasets, whoever reads it.
  testAccountScope(undefined, "reader"); testAccountScope(undefined, "stranger");
  shareProject("test-account", "city", [["reader", "viewer"]], [berlin.id]);
  shareProject("test-account", "empty", [], []);
  expect(await read("city")).toEqual({ area: [13, 52, 14, 53] });
  expect(await read("city", "reader")).toEqual({ area: [13, 52, 14, 53] });
  expect(await read("empty")).toEqual({ area: null });
  // Somebody else's data is no start of one's own.
  expect(await read(undefined, "reader")).toEqual({ area: null });
  // A project one cannot open is as one that is not there.
  expect(await read("city", "stranger")).toEqual([404, "not_found"]);
  expect(await read("none-such", "stranger")).toEqual([404, "not_found"]);
  unfileDataset("city", berlin.id, metadataDb());
  expect(await read("city", "reader")).toEqual({ area: null });
}, 60_000);

it("tells every account what one import may cover, as an admin set it", async () => {
  const area = async () => (await (await config(testAccountRequest(new Request("http://localhost/api/config")))).json()).importAreaKm2;
  expect(await area()).toEqual({ overture: 25000, osm: 10000 });
  process.env.DEZFIL_OVERTURE_MAX_KM2 = "300";
  try { expect(await area()).toEqual({ overture: 300, osm: 10000 }); } finally { delete process.env.DEZFIL_OVERTURE_MAX_KM2; }
});
