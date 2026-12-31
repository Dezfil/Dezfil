import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { importFromUrl } from "@/lib/ingest/remote";
import { refreshTable } from "@/lib/ingest/refresh";
import { lit } from "@/lib/ingest/sql";
import type { DataTable } from "@/lib/metadata/tables";
import { inspectTable } from "@/lib/table-service";
import { testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import type { GeometryChoice } from "./types";
import { inspectGeometry, previewGeometry, setGeometry } from "./service";

/**
 * A pair of texts with decimal commas, chosen by hand. Somebody who says that
 * a column holds longitudes says how `13,401` is meant: 13401 degrees do not
 * exist. The texts stay what they are, and the place is made from them.
 */

let dir: string, remote: string;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => {
  const { Readable } = await import("node:stream");
  return { statusCode: 200, headers: { "content-type": "text/csv" }, body: Readable.from([remote]) };
}) }));
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });

const scope = () => testAccountScope();
const GERMAN = "Name;Längengrad;Breitengrad;Preis\nEins;13,401;52,512;1,50\nZwei;13,452;52,501;2,75\nDrei;13,380;52,490;1.234,50\n";
/** A dataset that is there already, with every column as the text in the file. */
async function there(text: string): Promise<DataTable> {
  const file = path.join(dir, "orte.csv");
  await writeFile(file, text);
  return stored(`SELECT * FROM read_csv(${lit(file)}, delim = ';', header = true, all_varchar = true)`);
}
const revision = async (table: DataTable) => (await inspectGeometry(scope(), table.name)).revision;
const preview = async (table: DataTable, columns: string[], epsg?: number) =>
  previewGeometry(scope(), table.name, await revision(table), { format: "pair", columns, ...(epsg ? { epsg } : {}) } satisfies GeometryChoice);
const pairOf = (...pairs: [string, string][]) => there(["x;y", ...pairs.map((pair) => pair.join(";"))].join("\n") + "\n");
const DEGREES = ["Längengrad", "Breitengrad"];

describe("degrees with a decimal comma", () => {
  it("are read in a dataset that has them as texts, and applied", async () => {
    const table = await there(GERMAN);
    const seen = await preview(table, DEGREES);
    expect(seen).toMatchObject({ canApply: true, rowCount: 3, unreadableCount: 0, degreeCompatible: true, extent: [13.38, 52.49, 13.452, 52.512], projectionSuggestion: null, unreadableReason: null });
    expect(seen.sample.rows.map((row) => row.status)).toEqual(["readable", "readable", "readable"]);
    const set = await setGeometry(scope(), table.name, seen.revision, { format: "pair", columns: DEGREES });
    expect(set).toMatchObject({ extent: [13.38, 52.49, 13.452, 52.512], table: { rowCount: 3, geometryType: "POINT", geometryRecord: { unreadableCount: 0 } } });
    const after = await inspectTable(scope(), table.name);
    expect(after.preview.map((row) => row[set.table.geometryColumn!])).toEqual(["POINT (13.401 52.512)", "POINT (13.452 52.501)", "POINT (13.38 52.49)"]);
    expect(after.preview.map((row) => row.Längengrad)).toEqual(["13,401", "13,452", "13,380"]);
  });

  it("are read whatever the columns are called, with one of them a number", async () => {
    const file = path.join(dir, "orte.csv");
    await writeFile(file, "a;b\n13,401;52.51234\n0,120;52.50123\n");
    const table = await stored(`SELECT a, CAST(b AS DOUBLE) AS b FROM read_csv(${lit(file)}, delim = ';', header = true, all_varchar = true)`);
    expect(await preview(table, ["a", "b"])).toMatchObject({ unreadableCount: 0, extent: [0.12, 52.50123, 13.401, 52.51234] });
    expect(await preview(table, ["a", "b"], 4326)).toMatchObject({ unreadableCount: 0 });
  });

  it.each([
    // The import leaves such texts alone where commas separate the columns,
    // and where no name says what they are.
    ["commas", ["Längengrad", "Breitengrad"], (lon: string, lat: string) => `"${lon}","${lat}"`, ","],
    ["semicolons", ["a", "b"], (lon: string, lat: string) => `${lon};${lat}`, ";"],
  ] as const)("stay where they are after a refresh of a file with %s", async (_, names, row, separator) => {
    const file = (...pairs: [string, string][]) => [names.join(separator), ...pairs.map((pair) => row(...pair))].join("\n") + "\n";
    remote = file(["13,401", "52,512"], ["13,452", "52,501"]);
    const table = (await importFromUrl(scope(), "https://fixture.test/orte.csv")).tables[0];
    expect(table.geometryColumn).toBeNull();
    await setGeometry(scope(), table.name, await revision(table), { format: "pair", columns: [...names] });
    const places = async (next: DataTable) => (await inspectTable(scope(), table.name)).preview.map((one) => [one[names[0]], one[next.geometryColumn!]]);
    const next = await refreshTable(scope(), table.name);
    expect(next.geometryRecord).toMatchObject({ signal: "manual", unreadableCount: 0 });
    expect(await places(next)).toEqual([["13,401", "POINT (13.401 52.512)"], ["13,452", "POINT (13.452 52.501)"]]);
    remote = file(["13,380", "52,490"]);
    expect(await places(await refreshTable(scope(), table.name))).toEqual([["13,380", "POINT (13.38 52.49)"]]);
  });
});

describe("other numbers with a decimal comma", () => {
  it("are read under a projection where one of them settles the comma, and suggest one", async () => {
    const table = await pairOf(["391779,25", "5820072,5"], ["392779,125", "5821072,25"]);
    expect(await preview(table, ["x", "y"])).toMatchObject({ projectionSuggestion: { epsg: null }, unreadableReason: null });
    const placed = await preview(table, ["x", "y"], 25833);
    expect(placed).toMatchObject({ canApply: true, unreadableCount: 0, geometryType: "POINT" });
    expect(placed.extent![0]).toBeCloseTo(13.4, 1);
  });
});

describe("a pair that cannot be read", () => {
  const reason = async (table: DataTable, epsg?: number) => {
    const { sample, unreadableReason } = await preview(table, ["x", "y"], epsg);
    return { read: sample.rows.filter((row) => row.status === "readable").length, unreadableReason };
  };
  it("names the value that is none", async () => {
    expect(await reason(await pairOf(["N 13° 24′", "52.5"]))).toEqual({ read: 0, unreadableReason: "“N 13° 24′” in x is not a number." });
    expect(await reason(await pairOf(["13.4", "nord"]))).toEqual({ read: 0, unreadableReason: "“nord” in y is not a number." });
  });
  it("names the value that keeps a column with commas from being read, wherever it stands", async () => {
    const rows = Array.from({ length: 2_500 }, (): [string, string] => ["13,401", "52,512"]);
    const table = await pairOf(...rows, ["k. A.", "52,512"]);
    expect(await reason(table)).toEqual({ read: 0, unreadableReason: "Decimal commas, as in “13,401”, are read only if every value in x is such a number. “k. A.” is not." });
    // What the first rows say holds for all: the same is applied.
    expect(await setGeometry(scope(), table.name, await revision(table), { format: "pair", columns: ["x", "y"] })).toMatchObject({ extent: null });
  });
  it("names a value with a point beside one with a comma", async () => {
    expect(await reason(await pairOf(["13,401", "52.5"], ["13.452", "52.5"]))).toEqual({ read: 1, unreadableReason: "Decimal commas, as in “13,401”, are read only if every value in x is such a number. “13.452” is not." });
  });
  it("reads a degree with a point as it stands, beside one with a comma", async () => {
    const table = await pairOf(["13.401", "52.512"], ["13,5", "52.5"]);
    expect((await preview(table, ["x", "y"])).extent).toEqual([13.401, 52.512, 13.401, 52.512]);
    expect(await reason(table)).toEqual({ read: 1, unreadableReason: "Decimal commas, as in “13,5”, are read only if every value in x is such a number. “13.401” is not." });
  });
  it("names the value that is no longitude or no latitude", async () => {
    expect(await reason(await pairOf(["13,401", "52,512"], ["181,000", "52,512"]))).toEqual({ read: 0, unreadableReason: "“181,000” in x is not a longitude, which goes from -180 to 180." });
    expect(await reason(await pairOf(["13,401", "52,512"], ["13,401", "91,000"]))).toEqual({ read: 0, unreadableReason: "“91,000” in y is not a latitude, which goes from -90 to 90." });
  });
  it("names a value that can be two numbers under a projection in metres", async () => {
    expect(await reason(await pairOf(["389,234", "582,007"]), 25833)).toEqual({ read: 0, unreadableReason: "“389,234” in x can be 389.234 or 389234." });
  });
  it("cuts a long value", async () => {
    expect((await reason(await pairOf(["ab".repeat(500), "52"]))).unreadableReason).toBe(`“${"ab".repeat(20)}…” in x is not a number.`);
  });
  it("says nothing of cells of spaces, of missing ones, and of other formats", async () => {
    expect(await reason(await pairOf(["  ", "52.5"], ["13.4", ""]))).toEqual({ read: 0, unreadableReason: null });
    const table = await pairOf(["nowhere", "52.5"]);
    expect(await previewGeometry(scope(), table.name, await revision(table), { format: "wkt", columns: ["x"] })).toMatchObject({ unreadableCount: 1, unreadableReason: null });
  });
});
