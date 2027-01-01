import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TableListing } from "../../api";
import { mountForm } from "../../testing/field-host";
import { TablePicker } from "./TablePicker";

/** Two people's tables may have one name. A tool's search says whose each
 * is, and what it hands on is the one that was pressed. */
const table = (over: Partial<TableListing>) => ({
  id: "t1", name: "harbour_sketch", qualifiedName: "harbour_sketch", owner: { name: "Lena Vogt", sqlName: "lena" }, geometryColumn: "geometry", geometryType: "POINT",
  rowCount: 12, source: "sketch", sourceParams: null, projectIds: [], sizeBytes: 1, ...over,
}) as unknown as TableListing;
const theirs = table({ id: "t2", qualifiedName: "jonas.harbour_sketch", owner: { name: "Jonas Weber", sqlName: "jonas" }, rowCount: 7 });

let page: ReturnType<typeof mountForm>;
const picked = vi.fn();
beforeEach(() => { page = mountForm(); picked.mockClear(); });
afterEach(() => page.unmount());
const show = (value: string | null) => page.render(<TablePicker tables={[table({}), theirs]} recipes={[]} accepts={["point"]} value={value} onPick={picked} label="Table" />);

it("says whose a table of somebody else is, in its row and in its name", async () => {
  await show(null);
  await page.type(page.one("input"), "harbour");
  const rows = page.all("[data-table-row]");
  expect(rows.map((row) => row.textContent)).toEqual(["harbour_sketch12 features", "harbour_sketch7 features · by Jonas Weber"]);
  expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["harbour_sketch, 12 features, Points", "harbour_sketch by Jonas Weber, 7 features, Points"]);
});

it("hands on the one that was pressed, by the name that reaches it", async () => {
  await show(null);
  await page.type(page.one("input"), "harbour");
  await page.press(page.all("[data-table-row]")[1]);
  expect(picked).toHaveBeenLastCalledWith("jonas.harbour_sketch");
  await show("jonas.harbour_sketch");
  expect(page.one("[data-input-locked]").textContent).toBe("jonas.harbour_sketch7 features · PointsChange");
});

it("counts one feature as one, in the row, in its name and once it is chosen", async () => {
  const alone = [table({ rowCount: 1 }), { ...theirs, rowCount: 1 }];
  const of = (value: string | null) => page.render(<TablePicker tables={alone} recipes={[]} accepts={["point"]} value={value} onPick={picked} label="Table" />);
  await of(null);
  await page.type(page.one("input"), "harbour");
  const rows = page.all("[data-table-row]");
  expect(rows.map((row) => row.textContent)).toEqual(["harbour_sketch1 feature", "harbour_sketch1 feature · by Jonas Weber"]);
  expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["harbour_sketch, 1 feature, Points", "harbour_sketch by Jonas Weber, 1 feature, Points"]);
  await of("harbour_sketch");
  expect(page.one("[data-input-locked]").textContent).toBe("harbour_sketch1 feature · PointsChange");
});

it("counts the rows of a table without geometry, which has no features", async () => {
  const plain = table({ name: "population", qualifiedName: "population", geometryColumn: null, geometryType: null });
  const of = (value: string | null) => page.render(<TablePicker tables={[plain, { ...plain, id: "t3", name: "population_2026", qualifiedName: "population_2026", rowCount: 1 }]} recipes={[]} accepts={["none", "point"]} value={value} onPick={picked} label="Table" />);
  await of(null);
  await page.type(page.one("input"), "population");
  const rows = page.all("[data-table-row]");
  expect(rows.map((row) => row.textContent)).toEqual(["population12 rows", "population_20261 row"]);
  expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["population, 12 rows, No geometry", "population_2026, 1 row, No geometry"]);
  await of("population");
  expect(page.one("[data-input-locked]").textContent).toBe("population12 rows · No geometryChange");
});
