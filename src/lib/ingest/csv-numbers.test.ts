import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { resetQueryInstance, withConnection } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestFile } from "./ingest";
import { ident, lit } from "./sql";

/**
 * What a column of a CSV becomes, by the values it holds. The kinds and the
 * exact values were written down before the rule for decimal commas was, so
 * that the rule is held to them and not they to the rule.
 */

type Cell = string | number | null;
interface Case {
  what: string;
  /** The cells as they stand in the file, one row each. */
  cells: string[];
  kind: "DOUBLE" | "VARCHAR" | "BIGINT" | "DATE";
  /** The values, in the same order; where missing, the cells as they stand. */
  values?: Cell[];
}

/** In a file whose columns are separated by semicolons. */
const CASES: Case[] = [
  // Numbers with a decimal comma.
  { what: "decimal commas", cells: ["1,5", "2,25", "100,125"], kind: "DOUBLE", values: [1.5, 2.25, 100.125] },
  { what: "one decimal value among whole numbers", cells: ["1", "52,5", "3"], kind: "DOUBLE", values: [1, 52.5, 3] },
  { what: "negative numbers", cells: ["-1,5", "2", "-0,25"], kind: "DOUBLE", values: [-1.5, 2, -0.25] },
  { what: "a leading plus", cells: ["+1,5", "+2", "-3"], kind: "DOUBLE", values: [1.5, 2, -3] },
  { what: "spaces around", cells: [" 1,5", "2,5 ", "  3  "], kind: "DOUBLE", values: [1.5, 2.5, 3] },
  { what: "points as thousands marks", cells: ["1.234,56", "1.234", "1.234.567", "12,5"], kind: "DOUBLE", values: [1234.56, 1234, 1234567, 12.5] },
  { what: "thousands and one value that settles it", cells: ["1,234", "5,678", "0,5"], kind: "DOUBLE", values: [1.234, 5.678, 0.5] },
  { what: "shares below one, with three places", cells: ["0,234", "0,567"], kind: "DOUBLE", values: [0.234, 0.567] },
  { what: "no digit before the comma", cells: [",5", "-,25", "1,5"], kind: "DOUBLE", values: [0.5, -0.25, 1.5] },
  { what: "a power of ten", cells: ["1,5E+05", "2,5e-3", "1,5"], kind: "DOUBLE", values: [150000, 0.0025, 1.5] },
  { what: "many places", cells: ["13,404953999999999", "52,520008"], kind: "DOUBLE", values: [13.404953999999999, 52.520008] },
  { what: "empty values", cells: ["", "2,5", '""', "3"], kind: "DOUBLE", values: [null, 2.5, null, 3] },
  { what: "quoted fields", cells: ['"1,5"', '"1.234,5"', "2"], kind: "DOUBLE", values: [1.5, 1234.5, 2] },
  { what: "whole numbers of fifteen digits", cells: ["123456789012345", "0,5"], kind: "DOUBLE", values: [123456789012345, 0.5] },

  // Values that can be read in two ways stay as they are.
  { what: "a comma before three digits in every row", cells: ["1,234", "5,678"], kind: "VARCHAR" },
  { what: "points as thousands marks alone", cells: ["1.234.567", "5.678.901"], kind: "VARCHAR" },
  { what: "a point and a comma before three digits", cells: ["1.234", "5,678"], kind: "VARCHAR" },

  // Everything that is no such number keeps its kind and its values.
  { what: "a point before three digits", cells: ["1.234", "5.678"], kind: "DOUBLE", values: [1.234, 5.678] },
  { what: "numbers with a point", cells: ["1.5", "-2.25", "3"], kind: "DOUBLE", values: [1.5, -2.25, 3] },
  { what: "points and commas for decimals, mixed", cells: ["1.5", "2,5"], kind: "VARCHAR" },
  { what: "whole numbers", cells: ["1", "20", "-3"], kind: "BIGINT", values: [1, 20, -3] },
  { what: "large whole numbers", cells: ["123456789012345678", "5"], kind: "BIGINT", values: ["123456789012345678", "5"] },
  { what: "whole numbers larger than any the file format holds", cells: ["12345678901234567890", "5"], kind: "DOUBLE", values: [12345678901234567000, 5] },
  { what: "a whole number no decimal holds exactly, beside a decimal", cells: ["123456789012345678", "0,5"], kind: "VARCHAR" },
  { what: "post codes with a leading zero", cells: ["01067", "10115"], kind: "VARCHAR" },
  { what: "a leading zero beside a decimal", cells: ["01067", "12,5"], kind: "VARCHAR" },
  { what: "phone numbers", cells: ["030 1234", "+49 30 12"], kind: "VARCHAR" },
  { what: "phone numbers without spaces", cells: ["+493012345678", "03012345678"], kind: "VARCHAR" },
  { what: "dates", cells: ["01.02.2023", "13.02.2023"], kind: "DATE", values: ["2023-02-01", "2023-02-13"] },
  { what: "days and months", cells: ["01.02.", "13.02."], kind: "VARCHAR" },
  { what: "versions", cells: ["1.2.3", "1.2.4"], kind: "VARCHAR" },
  { what: "a list of numbers", cells: ["1,2,3", "4,5"], kind: "VARCHAR" },
  { what: "groups of the wrong size", cells: ["12.34,5", "1,5"], kind: "VARCHAR" },
  { what: "a unit", cells: ["12,5 %", "3,5 %"], kind: "VARCHAR" },
  { what: "one word among the numbers", cells: ["1,5", "2,5", "k. A."], kind: "VARCHAR" },
  { what: "a cell of spaces among the numbers", cells: ["1,5", "   ", "2,5"], kind: "VARCHAR" },
  { what: "words", cells: ["eins", "zwei"], kind: "VARCHAR" },
  { what: "nothing at all", cells: ["", ""], kind: "VARCHAR", values: [null, null] },
];

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb(); resetQueryInstance();
});
afterEach(async () => {
  closeMetadataDb(); resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function imported(text: string, name = "table.csv"): Promise<DataTable> {
  const file = path.join(dir, name);
  await writeFile(file, text);
  return ingestFile(testAccountScope(), file, name);
}

/** A dataset's column, as it is stored. */
async function column(table: DataTable, name: string): Promise<{ kind: string; values: Cell[] }> {
  const from = `read_parquet(${lit(path.join(dataDir(), table.file))})`;
  return withConnection(async (conn) => {
    const described = (await conn.runAndReadAll(`DESCRIBE SELECT ${ident(name)} FROM ${from}`)).getRowObjects()[0];
    const kind = String(described.column_type);
    const value = kind === "DOUBLE" ? ident(name) : `CAST(${ident(name)} AS VARCHAR)`;
    const rows = (await conn.runAndReadAll(`SELECT ${value} AS value FROM ${from}`)).getRowObjects();
    return { kind, values: rows.map((row) => row.value as Cell) };
  });
}
const expected = (one: Case) => ({ kind: one.kind,
  values: (one.values ?? one.cells).map((value) => one.kind === "DOUBLE" || value === null ? value : String(value)) });

describe("a column of a file separated by semicolons", () => {
  it.each(CASES)("of $what is $kind", async (one) => {
    const table = await imported(["id;wert;ende", ...one.cells.map((cell, i) => `z${i};${cell};x`)].join("\n") + "\n");
    expect(await column(table, "wert")).toEqual(expected(one));
    expect((await column(table, "ende")).values).toEqual(one.cells.map(() => "x"));
  });
});

/** Files that differ in more than the values of one column. */
const FILES: { what: string; text: string; columns: Record<string, { kind: string; values: Cell[] }> }[] = [
  { what: "columns separated by tabs", text: "id\twert\na\t1,5\nb\t2\n", columns: { wert: { kind: "DOUBLE", values: [1.5, 2] } } },
  { what: "columns separated by bars", text: "id|wert\na|1,5\nb|2\n", columns: { wert: { kind: "DOUBLE", values: [1.5, 2] } } },
  { what: "lines that end as on Windows", text: "id;wert\r\na;1,5\r\nb;2\r\n", columns: { wert: { kind: "DOUBLE", values: [1.5, 2] } } },
  { what: "nothing but decimal commas", text: "a;b\n52,5;13,4\n51,25;7\n", columns: { a: { kind: "DOUBLE", values: [52.5, 51.25] }, b: { kind: "DOUBLE", values: [13.4, 7] } } },
  // Here every line has one comma more than it has separators.
  { what: "a decimal comma in every cell", text: "a;b\n52,5;13,4\n51,25;7,5\n", columns: { a: { kind: "DOUBLE", values: [52.5, 51.25] }, b: { kind: "DOUBLE", values: [13.4, 7.5] } } },
  { what: "a decimal comma in every cell, between tabs", text: "a\tb\n52,5\t13,4\n51,25\t7,5\n", columns: { a: { kind: "DOUBLE", values: [52.5, 51.25] }, b: { kind: "DOUBLE", values: [13.4, 7.5] } } },
  // Commas separate the columns: nothing in them is read another way.
  { what: "columns separated by commas", text: 'id,wert\na,"1,5"\nb,"2,5"\n', columns: { wert: { kind: "VARCHAR", values: ["1,5", "2,5"] } } },
  { what: "columns separated by commas, with semicolons in the text", text: "id,wert\n1;2,5\n3;4,6\n", columns: { id: { kind: "VARCHAR", values: ["1;2", "3;4"] }, wert: { kind: "BIGINT", values: ["5", "6"] } } },
];

it.each(FILES)("reads $what", async ({ text, columns }) => {
  const table = await imported(text);
  for (const [name, stored] of Object.entries(columns)) expect(await column(table, name)).toEqual(stored);
});
