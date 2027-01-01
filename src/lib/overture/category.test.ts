import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { withConnection } from "@/lib/duckdb";
import { PLACE_CATEGORIES } from "./catalogue";
import {
  buildOvertureCount,
  buildOverturePreview,
  buildOvertureQuery,
  type OvertureSelection,
} from "./query";

/**
 * The category filter, run on a file with the columns a Places release has
 * since September 2026: `taxonomy` and `basic_category`, and no `categories`.
 * The words are of Overture's own list of that release.
 */

const PLACES: [name: string, hierarchy: string[] | null][] = [
  ["Plain restaurant", ["food_and_drink", "restaurant"]],
  ["Trattoria", ["food_and_drink", "restaurant", "european_restaurant", "italian_restaurant"]],
  ["Corner shop", ["shopping", "food_and_beverage_store", "grocery_store"]],
  ["Surgery", ["health_care", "outpatient_care_facility", "diagnostics_imaging_or_lab_service", "doctors_office"]],
  ["Dentist", ["health_care", "outpatient_care_facility", "dental_clinic", "orthodontics"]],
  ["Mall", ["shopping", "shopping_mall"]],
  ["Savings bank", ["services_and_business", "financial_service", "bank_or_credit_union"]],
  ["Nobody knows", null],
];
const COLUMNS = ["id", "geometry", "names", "basic_category", "taxonomy", "bbox"];

let dir: string;
let file: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  file = path.join(dir, "places.parquet");
  const rows = PLACES.map(([name, hierarchy], i) => {
    const words = hierarchy?.map((word) => `'${word}'`).join(", ");
    const taxonomy = words
      ? `{'primary': '${hierarchy!.at(-1)}', 'hierarchy': [${words}], 'alternates': NULL::VARCHAR[]}`
      : "NULL";
    return `SELECT '${i}' AS id, ST_Point(13.4, 52.5) AS geometry, {'primary': '${name}'} AS names,
      ${taxonomy}::STRUCT("primary" VARCHAR, hierarchy VARCHAR[], alternates VARCHAR[]) AS taxonomy,
      {'xmin': 13.4, 'xmax': 13.4, 'ymin': 52.5, 'ymax': 52.5} AS bbox`;
  });
  await withConnection((conn) => conn.run(`COPY (${rows.join(" UNION ALL ")}) TO '${file}' (FORMAT PARQUET)`));
});

afterAll(() => rm(dir, { recursive: true, force: true }));

const selection = (category?: string): OvertureSelection => ({
  theme: "places",
  release: "2026-12-16.0",
  scope: { kind: "bbox", bbox: [13, 52, 14, 53] },
  semantics: "within",
  ...(category ? { category } : {}),
});

/** The statement as built, reading the file in place of the public bucket. */
async function rows(sql: string): Promise<Record<string, unknown>[]> {
  const local = sql.replace(/read_parquet\(\[[^\]]*\][^)]*\)/, `read_parquet('${file}')`);
  expect(local).not.toContain("s3://");
  return withConnection(async (conn) => (await conn.runAndReadAll(local)).getRowObjects());
}

const names = async (category: string) =>
  (await rows(buildOvertureQuery(selection(category), COLUMNS))).map((row) => row.name).sort();

describe("places by category", () => {
  it("takes a category with every kind under it", async () => {
    expect(await names("restaurant")).toEqual(["Plain restaurant", "Trattoria"]);
    expect(await names("italian_restaurant")).toEqual(["Trattoria"]);
  });

  it("counts, previews and imports the same places", async () => {
    const [{ n }] = await rows(buildOvertureCount(selection("restaurant")));
    expect(Number(n)).toBe(2);
    expect(await rows(buildOverturePreview(selection("restaurant"), 10))).toHaveLength(2);
  });

  it("gives each place its category as a plain column", async () => {
    const all = await rows(buildOvertureQuery(selection(), COLUMNS));
    expect(all).toHaveLength(PLACES.length);
    expect(all.find((row) => row.name === "Trattoria")?.category).toBe("italian_restaurant");
    expect(all.find((row) => row.name === "Nobody knows")?.category).toBeNull();
  });

  it.each([
    ["supermarket", "Corner shop"],
    ["doctor", "Surgery"],
    ["dentist", "Dentist"],
    ["shopping_center", "Mall"],
  ])("still reads %s, which a table imported earlier may have stored", async (stored, name) => {
    expect(await names(stored)).toEqual([name]);
  });

  it("offers each category once, and none by a word that Overture gave up", () => {
    const values = PLACE_CATEGORIES.map(({ value }) => value);
    expect(new Set(values).size).toBe(values.length);
    for (const gone of ["supermarket", "doctor", "dentist", "shopping_center"]) {
      expect(values).not.toContain(gone);
    }
  });
});
