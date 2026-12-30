import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { open } from "@/lib/metadata/db";
import { registerTable, type DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { parseSelector, type Selector } from "./query";
import { OSM_CLASSES, osmStem, osmTableName, osmTableNames } from "./table-names";

const picked = (...entries: string[]) => entries.map((entry) => parseSelector(entry)!) as Selector[];

describe("what the names start with", () => {
  it.each<[string, unknown, Selector[] | null, string]>([
    ["the name given", "  Cafés ", picked("amenity=cafe"), "Cafés"],
    ["a word of the tags, without a name", " ", picked("building", "amenity=cafe"), "osm_cafe"],
    ["the source, for a query of one's own", "", null, "osm_import"],
    ["what is no text as if there were none", 7, picked("highway"), "osm_highway"],
  ])("is %s", (_, name, selectors, stem) => expect(osmStem(name, selectors)).toBe(stem));
});

describe("the names shown are the names given", () => {
  let db: Database;
  let scope: ReturnType<typeof testAccountScope>;
  beforeEach(() => { db = open(":memory:"); scope = testAccountScope(db); });
  afterEach(() => { db.close(); });
  let count = 0;
  const table = (): Omit<DataTable, "name"> => ({
    id: `t${count += 1}`, sourceFilename: null, file: `tables/t${count}.parquet`, format: "geoparquet", geometryColumn: null,
    geometryType: null, crsAssumed: false, headerSuspect: false, rowCount: 1, createdAt: "2026-01-01T00:00:00Z",
    source: "osm", sourceParams: null, importedAt: "2026-01-01T00:00:00Z",
  });

  it.each<[string, string[], string[]]>([
    ["osm_restaurant", [], ["osm_restaurant_points", "osm_restaurant_lines", "osm_restaurant_polygons"]],
    ["Cafés in Köln", [], ["cafes_in_koln_points", "cafes_in_koln_lines", "cafes_in_koln_polygons"]],
    ["parks", ["parks_points", "parks_polygons", "parks_polygons_2"], ["parks_points_2", "parks_lines", "parks_polygons_3"]],
    ["2026", [], ["t2026_points", "t2026_lines", "t2026_polygons"]],
    // What follows a dot goes, as in a file's name, and the three would be one.
    ["v1.2", [], ["v1", "v1_2", "v1_3"]],
  ])("for %s beside %j", (stem, taken, names) => {
    for (const name of taken) registerTable(scope, table(), name, db);
    expect(osmTableNames(stem, taken)).toEqual(names);
    // As the import registers them, one after the other.
    expect(OSM_CLASSES.map((cls) => registerTable(scope, table(), osmTableName(stem, cls), db).name)).toEqual(names);
  });
});
