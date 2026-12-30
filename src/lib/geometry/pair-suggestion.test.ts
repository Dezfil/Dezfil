import { afterEach, beforeEach, expect, it } from "vitest";
import { testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { insertTable } from "@/lib/metadata/tables";
import { inspectGeometry, previewGeometry } from "./service";
import { CHOOSE_PROJECTION, NEXT_TO_YOUR_DATA } from "./suggest-projection";

/** Stations in Berlin in ETRS89 / UTM 33N, which UTM 32N reads too, 400 km
 * further west. */
let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

const STATIONS = "SELECT 388000 + i * 500 AS x, 5817000 + i * 400 AS y FROM range(20) t(i)";
const geometry = { geometryColumn: "geom", geometryType: "POLYGON" };
const box = (west: number, south: number, east: number, north: number) => stored(`SELECT ST_MakeEnvelope(${west}, ${south}, ${east}, ${north}) AS geom`, geometry);
const berlin = () => box(13.1, 52.35, 13.75, 52.67);

async function suggestion(select = STATIONS, choice: { columns: [string, string]; epsg?: number } = { columns: ["x", "y"] }) {
  const table = await stored(select), scope = testAccountScope();
  const preview = await previewGeometry(scope, table.name, (await inspectGeometry(scope, table.name)).revision, { format: "pair", ...choice });
  return preview.projectionSuggestion;
}
const chosen = { epsg: 25833, reason: NEXT_TO_YOUR_DATA };
const none = { epsg: null, reason: CHOOSE_PROJECTION };

it("suggests the projection that puts the rows next to another table", async () => {
  await berlin();
  expect(await suggestion()).toEqual(chosen);
  await box(-180, -90, 180, 90);
  expect(await suggestion()).toEqual(chosen);
});

it("suggests none without another table, or when two projections fit", async () => {
  expect(await suggestion()).toEqual(none);
  await berlin();
  await box(7.3, 52.4, 7.6, 52.6);
  expect(await suggestion()).toEqual(none);
});

it("leaves out a row at 0/0 and one far off among twenty", async () => {
  await berlin();
  expect(await suggestion("SELECT CASE i WHEN 3 THEN 0 WHEN 7 THEN 9388000 ELSE 388000 + i * 500 END AS x, CASE i WHEN 3 THEN 0 ELSE 5817000 + i * 400 END AS y FROM range(20) t(i)")).toEqual(chosen);
});

it.each([
  ["degrees", "SELECT 13.4 AS x, 52.5 AS y FROM range(20)", undefined],
  ["the two columns swapped", STATIONS, ["y", "x"]],
  ["feet of another country", "SELECT 980000 + i * 500 AS x, 200000 + i * 400 AS y FROM range(20) t(i)", undefined],
  ["prices and amounts", "SELECT 1200 + i * 350 AS x, 4500 + i * 75 AS y FROM range(20) t(i)", undefined],
] as const)("suggests nothing for %s", async (name, select, columns) => {
  await berlin();
  expect(await suggestion(select, { columns: columns ? [...columns] : ["x", "y"] })).toEqual(name === "degrees" ? null : none);
});

it("suggests nothing where a projection was sent, for text too", async () => {
  await berlin();
  expect(await suggestion(STATIONS, { columns: ["x", "y"], epsg: 25832 })).toBeNull();
  expect(await suggestion("SELECT (388000 + i * 500)::VARCHAR AS x, (5817000 + i * 400)::VARCHAR AS y FROM range(20) t(i)")).toEqual(chosen);
});

it("is not told apart by a table that only somebody else can open", async () => {
  const theirs = testAccountScope(undefined, "someone");
  const table = await berlin();
  const stations = await stored(STATIONS);
  insertTable(theirs, { ...stations, id: "their-stations", name: "their_stations" });
  const ask = async () => previewGeometry(theirs, "their_stations", (await inspectGeometry(theirs, "their_stations")).revision, { format: "pair", columns: ["x", "y"] });
  const alone = await ask();
  expect(alone.projectionSuggestion).toEqual(none);
  // Filed where they can open it, the same table counts; taken out, the
  // answer is what it was before.
  shareProject("test-account", "shared", [["someone", "viewer"]], [table.id]);
  expect((await ask()).projectionSuggestion).toEqual(chosen);
  unfileDataset("shared", table.id);
  expect(await ask()).toEqual(alone);
});
