import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import path from "node:path";
import { testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { metadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";
import * as engine from "@/lib/duckdb";
import { boxOf, reachableTableBoxes, rememberedBoxesForTests, tableBoxes } from "./table-extents";

let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { vi.restoreAllMocks(); await cleanupGeometryTest(dir); });

const geometry = { geometryColumn: "geom", geometryType: "POINT" };

it("reads the box a stored file names, and none where there is none", async () => {
  const cases: [string, string, unknown][] = [
    ["points", "SELECT ST_Point(13 + i, 52 - i) AS geom FROM range(3) t(i)", [13, 50, 15, 52]],
    ["one point", "SELECT ST_Point(13, 52) AS geom", [13, 52, 13, 52]],
    ["with heights", "SELECT ST_GeomFromText('LINESTRING Z (13 52 900, 14 53 901)') AS geom", [13, 52, 14, 53]],
    ["the label another writer gives", "SELECT ST_SetCRS(ST_Point(13, 52), 'EPSG:4326') AS geom", [13, 52, 13, 52]],
    ["an empty shape beside a real one", "SELECT ST_Point(1, 2) AS geom UNION ALL SELECT ST_GeomFromText('POINT EMPTY')", [1, 2, 1, 2]],
    ["across the date line", "SELECT ST_Point(179, 2) AS geom UNION ALL SELECT ST_Point(-179, 2)", [-179, 2, 179, 2]],
    ["no rows", "SELECT ST_Point(1, 2) AS geom WHERE false", null],
    ["no shapes", "SELECT NULL::GEOMETRY AS geom", null],
    ["only an empty shape", "SELECT ST_GeomFromText('POINT EMPTY') AS geom", null],
    ["another system, by a person's own SQL", "SELECT ST_SetCRS(ST_Point(390000, 5820000), 'EPSG:25833') AS geom", null],
    ["another system in small numbers", "SELECT ST_SetCRS(ST_Point(13, 52), 'EPSG:25833') AS geom", null],
    ["metres that name no system", "SELECT ST_Point(390000, 5820000) AS geom", null],
  ];
  const tables: DataTable[] = [];
  for (const [, select] of cases) tables.push(await stored(select, geometry));
  const boxes = await tableBoxes(tables);
  expect(cases.map(([name], i) => [name, boxes.get(tables[i].id) ?? null])).toEqual(cases.map(([name, , box]) => [name, box]));
});

it("takes the box of the table's own geometry column", async () => {
  const two = await stored("SELECT ST_Point(1, 2) AS other, ST_Point(3, 4) AS geom", geometry);
  const plain = await stored("SELECT ST_Point(1, 2) AS other");
  expect([...await tableBoxes([two, plain])]).toEqual([[two.id, [3, 4, 3, 4]]]);
});

it("refuses a box that is no box, and brings one just over the edge back to it", () => {
  for (const bbox of [undefined, null, "1,2,3,4", [1, 2], [1, 2, 3, 4, 5], [3, 2, 1, 4], [1, 4, 3, 2], [1, 2, null, 4], [-180, -90, 190, 90]]) {
    expect(boxOf({ bbox }), JSON.stringify(bbox)).toBeNull();
  }
  expect(boxOf({ bbox: [-180.00000000000003, -90, 180, 90] })).toEqual([-180, -90, 180, 90]);
  expect(boxOf({ bbox: [1, 2, 3, 4], crs: null })).toBeNull();
});

it("remembers a box by the file, and looks again after a change and after a file could not be read", async () => {
  const table = await stored("SELECT ST_Point(13, 52) AS geom", geometry);
  const connections = vi.spyOn(engine, "withConnection");
  const again = async (file = table.file) => (await tableBoxes([{ ...table, file }])).get(table.id) ?? null;
  expect(await again()).toEqual([13, 52, 13, 52]);
  expect(await again()).toEqual([13, 52, 13, 52]);
  expect(connections).toHaveBeenCalledTimes(1);

  const other = await stored("SELECT ST_Point(7, 8) AS geom", geometry);
  expect(await again(other.file)).toEqual([7, 8, 7, 8]);

  const gone = await stored("SELECT ST_Point(9, 9) AS geom", geometry);
  await rm(path.join(process.env.DEZFIL_DATA_DIR!, gone.file));
  expect((await tableBoxes([gone, table])).size).toBe(1);
  expect(rememberedBoxesForTests().some((key) => key.includes(gone.file))).toBe(false);
});

it("gives an account the boxes of the tables it can open, and no others", async () => {
  const mine = await stored("SELECT ST_Point(1, 1) AS geom", geometry);
  const theirs = testAccountScope(undefined, "someone");
  shareProject("test-account", "shared", [["someone", "viewer"]], [mine.id]);
  const boxes = async () => (await reachableTableBoxes(theirs)).map(({ table, owner, box }) => [table.id, owner.name, box]);
  expect(await boxes()).toEqual([[mine.id, "test-account", [1, 1, 1, 1]]]);
  unfileDataset("shared", mine.id, metadataDb());
  expect(await boxes()).toEqual([]);
});
