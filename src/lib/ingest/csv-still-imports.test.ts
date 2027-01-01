import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { dataDir } from "@/lib/config";
import { resetQueryInstance, withConnection } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { forgetCsvRecord } from "@/lib/test-support/csv-record";
import { ingestFile } from "./ingest";
import { importFromUrl } from "./remote";
import { refreshTable } from "./refresh";
import { ident, lit } from "./sql";

/**
 * Reading a CSV a second time, for its decimal commas, is a guess. A file the
 * engine reads by itself is imported whatever comes of that guess, with the
 * same rows, and with the same values: a text can become the number it says,
 * and nothing else changes. Only where the engine took the decimal commas for
 * separators do the columns come out as the file's own first line names them.
 */

let remote: string, dir: string;
vi.mock("@/lib/net/remote-fetch", () => ({ openRemote: vi.fn(async () => {
  const { Readable } = await import("node:stream");
  return { statusCode: 200, headers: { "content-type": "text/csv" }, body: Readable.from([remote]) };
}) }));
beforeAll(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb(); resetQueryInstance();
});
afterAll(async () => {
  closeMetadataDb(); resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

interface Held { names: string[]; kinds: string[]; rows: (string | null)[][] }
/** Names, kinds and values, but for a geometry that was made of them. */
const read = (from: string) => withConnection(async (conn): Promise<Held> => {
  const columns = (await conn.runAndReadAll(`DESCRIBE SELECT * FROM ${from}`)).getRowObjects()
    .map((c) => ({ name: String(c.column_name), kind: String(c.column_type) })).filter((c) => !c.kind.startsWith("GEOMETRY"));
  const { names, kinds } = { names: columns.map((c) => c.name), kinds: columns.map((c) => c.kind) };
  return { names, kinds, rows: (await conn.runAndReadAll(`SELECT ${names.map((n) => `CAST(${ident(n)} AS VARCHAR)`).join(", ")} FROM ${from}`)).getRowsJson() as Held["rows"] };
});
let count = 0;
async function written(text: string): Promise<string> {
  const file = path.join(dir, `file-${count++}.csv`);
  await writeFile(file, text);
  return file;
}
/** The file as the engine alone reads it, written where a dataset would be. */
const convert = async (text: string, artifact: string) => {
  const source = await written(text);
  await withConnection((conn) => conn.run(`COPY (SELECT * FROM read_csv(${lit(source)})) TO ${lit(artifact)} (FORMAT PARQUET)`));
};
/** What the engine makes of the file by itself, or null where it cannot read it. */
async function plainly(text: string): Promise<Held | null> {
  const artifact = path.join(dir, `plain-${count}.parquet`);
  try { await convert(text, artifact); } catch { return null; }
  return read(`read_parquet(${lit(artifact)})`);
}
const stored = (table: DataTable) => read(`read_parquet(${lit(path.join(dataDir(), table.file))})`);
/** The numbers a file has in a column that the engine alone leaves as text,
 * read off the file by a person and not worked out from it here. */
type Numbers = Record<string, (number | null)[]>;
/** The same rows, kinds and values, but for the columns of such numbers. */
function sameAs(held: Held, plain: Held, numbers: Numbers = {}) {
  expect(held.names).toEqual(plain.names);
  expect(Object.keys(numbers).filter((name) => !held.names.includes(name)), "columns the file does not have").toEqual([]);
  expect(held.rows.length).toBe(plain.rows.length);
  held.names.forEach((name, i) => {
    const now = held.rows.map((row) => row[i]), expected = Object.hasOwn(numbers, name) ? numbers[name] : null;
    if (expected === null) expect([held.kinds[i], ...now], name).toEqual([plain.kinds[i], ...plain.rows.map((row) => row[i])]);
    else {
      expect([held.kinds[i], plain.kinds[i]], name).toEqual(["DOUBLE", "VARCHAR"]);
      expect(now.map((value) => value === null ? null : Number(value)), name).toEqual(expected);
    }
  });
}

/** First lines without a comma, above rows that commas separate. */
const TITLES = ["Messwerte; Stand 2024", "Messwerte;", "Messwerte\tStand 2024", "Messwerte | Stand 2024", "a;b;c", "2019;2020", "Stand: 1. Mai; 12 Uhr"];
const ROWS = {
  "a word and whole numbers": "Berlin,1,2\nParis,3,4\n",
  "whole numbers": "1,2\n3,4\n5,6\n",
  "words": "Berlin,Mitte\nParis,Louvre\n",
  "numbers with a point": "Zoo,52.5,13.4\nMitte,52.6,13.3\n",
  "semicolons in a text": "x;y,1,2\nz;w,3,4\n",
  "quoted decimal commas": 'Zoo,"52,5","13,4"\nMitte,"52,6","13,3"\n',
  "dates": "2024-01-01,1\n2024-01-02,2\n",
  "a quoted text with a line break": 'Zoo,"am\nPark"\nMitte,"am\nFluss"\n',
};
const TITLED = TITLES.flatMap((title) => Object.entries(ROWS).map(([what, rows]) => [`${JSON.stringify(title)} above ${what}`, `${title}\n${rows}`] as const));

const OTHERS: Record<string, string> = {
  "commas with a header": "name,lat,lon\nZoo,52.5,13.4\n",
  "commas and no header": "Zoo,52.5,13.4\nMitte,52.6,13.3\n",
  "semicolons and no header": "Zoo;52,5;13,4\nMitte;52,6;13,3\n",
  "decimal commas alone and no header": "52,5;13,4\n51,25;7,5\n",
  "a first row of whole numbers and no header": "52;13\n52,5;13,4\n51,25;7,5\n",
  "one column of decimal commas": "wert\n1,5\n2,5\n",
  "one column of words": "name\nBerlin\nParis\n",
  "a title and semicolons": "Bericht 2024\nort;wert\nZoo;1,5\nMitte;2,5\n",
  "two titles and semicolons": "Bericht 2024\nStand: Mai\nort;wert\nZoo;1,5\nMitte;2,5\n",
  "a header that is longer": "a;b;c\n1,5;2,5\n3,5;4,5\n",
  "a header that is shorter": "a;b\n1,5;2,5;3,5\n3,5;4,5;5,5\n",
  "names that repeat": "wert;wert;Wert\n1,5;2,5;x\n3,5;4,5;y\n",
  "a name that is empty": "ort;;wert\nZoo;1,5;2,5\nMitte;3,5;4,5\n",
  "a header alone": "a;b\n",
  "a quote that is not closed": 'ort;wert\nZoo;"1,5\nMitte;2,5\n',
  "quotes doubled in a text": 'ort;wert\n"der ""alte"" Zoo";1,5\nMitte;2,5\n',
  "a last line that is shorter": "a;b\n1,5;2,5\n3,5;4,5\n7,5\n",
  "a last line that is longer": "ort;wert\nZoo;1,5\nMitte;2,5;3,5\n",
  "spaces for separators": "a b\n1,5 2,5\n3,5 4,5\n",
  "colons in times": "zeit;wert\n12:30;1,5\n13:30;2,5\n",
};

/** Which of these files hold numbers with a decimal comma. All others come out
 * as the engine reads them, to the kind of every column. */
const NUMBERS: Record<string, Numbers> = {
  "a title and semicolons": { wert: [1.5, 2.5] },
  "two titles and semicolons": { wert: [1.5, 2.5] },
  "names that repeat": { wert: [1.5, 3.5], wert_1: [2.5, 4.5] },
  "a name that is empty": { column1: [1.5, 3.5], wert: [2.5, 4.5] },
  "quotes doubled in a text": { wert: [1.5, 2.5] },
  "colons in times": { wert: [1.5, 2.5] },
};

describe("a CSV the engine reads by itself is imported, with the same rows and values", () => {
  it("and every file with numbers is one of them", () => {
    const names = [...TITLED.map(([what]) => what), ...Object.keys(OTHERS)];
    expect(Object.keys(NUMBERS).filter((what) => !names.includes(what))).toEqual([]);
  });
  it.each([...TITLED, ...Object.entries(OTHERS)])("%s", async (what, text) => {
    const plain = await plainly(text);
    expect(plain, "the engine reads it").not.toBeNull();
    sameAs(await stored(await ingestFile(testAccountScope(), await written(text), "file.csv")), plain!, NUMBERS[what]);
  });

  it("and so is a large one whose later lines contradict its first ones", async () => {
    const many = (row: string, n = 30_000) => `${row}\n`.repeat(n);
    for (const text of [`a;b\n${many("1,5;2,5")}1,5 2,5\n`, `a;b\n${many("1,5;2,5")}1,x;y,5\n`]) {
      const plain = await plainly(text);
      expect(plain, "the engine reads it").not.toBeNull();
      sameAs(await stored(await ingestFile(testAccountScope(), await written(text), "file.csv")), plain!);
    }
  });
});

describe("a file whose decimal commas were taken for separators", () => {
  it.each<[string, string, [string, (string | number)[]][]]>([
    ["a column that can also mean thousands", "hoch;breit\n52,500;13,4\n51,250;7,5\n", [["hoch", ["52,500", "51,250"]], ["breit", [13.4, 7.5]]]],
    ["three decimals everywhere", "hoch;breit\n52,500;13,400\n51,250;7,500\n", [["hoch", ["52,500", "51,250"]], ["breit", ["13,400", "7,500"]]]],
    ["a header of years", "2019;2020\n1,5;2,5\n3,5;4,5\n", [["2019", [1.5, 3.5]], ["2020", [2.5, 4.5]]]],
    ["years beside words", "Quote;2020\n1,5;2,5\n3,5;4,5\n", [["Quote", [1.5, 3.5]], ["2020", [2.5, 4.5]]]],
    ["a header that begins with a number", "1. Quartal;2. Quartal\n1,5;2,5\n3,5;4,5\n", [["1. Quartal", [1.5, 3.5]], ["2. Quartal", [2.5, 4.5]]]],
    ["an empty line above the header", "\nlat;lon\n52,5;13,4\n51,25;7,5\n", [["lat", [52.5, 51.25]], ["lon", [13.4, 7.5]]]],
    ["tabs, and one column of thousands", "a\tb\tc\n1,234\t2,5\t3,5\n4,567\t5,5\t6,5\n", [["a", ["1,234", "4,567"]], ["b", [2.5, 5.5]], ["c", [3.5, 6.5]]]],
    ["a mark at the start and line ends of Windows", "\ufeffhoch;breit\r\n52,500;13,4\r\n51,250;7,5\r\n", [["hoch", ["52,500", "51,250"]], ["breit", [13.4, 7.5]]]],
  ])("has the columns its first line names, with %s", async (_, text, columns) => {
    const { names, rows } = await stored(await ingestFile(testAccountScope(), await written(text), "file.csv"));
    expect(names).toEqual(columns.map(([name]) => name));
    columns.forEach(([name, values], i) => expect(rows.map((row) => typeof values[0] === "number" ? Number(row[i]) : row[i]), name).toEqual(values));
  });
});

describe("a dataset whose file has changed is refreshed", () => {
  const fromLink = async (text: string) => { remote = text; return (await importFromUrl(testAccountScope(), "https://fixture.test/daten.csv")).tables[0]; };
  /** The dataset as the engine alone read it, before decimal commas were known. */
  const asBefore = async (table: DataTable, text: string) => {
    const file = path.join(dataDir(), table.file);
    await rm(file);
    await convert(text, file);
    forgetCsvRecord(table);
  };

  it.each([
    ["semicolons", "ort;wert\nZoo;1,5\nMitte;2,5\n", "ort;wert;neu\nZoo;1,5;3,5\nMitte;2,5;4,5\n", ["ort", "wert", "neu"]],
    ["semicolons and nothing but decimal commas", "a;b\n1,5;2,5\n3,5;4,5\n", "a;b;neu\n1,5;2,5;5,5\n3,5;4,5;6,5\n", ["a", "b", "neu"]],
    ["commas and a title", "Messwerte; Stand 2024\nBerlin,1\nParis,3\n", "Messwerte; Stand 2025\nBerlin,1,2\nParis,3,4\n", ["column0", "column1", "column2"]],
  ])("with one column more, in a file with %s", async (_, before, after, names) => {
    const table = await fromLink(before);
    remote = after;
    expect((await stored(await refreshTable(testAccountScope(), table.name))).names).toEqual(names);
  });

  it("with one column more, and keeps the names it has where its numbers were cut at their commas", async () => {
    const before = "a;b\n1,5;2,5\n3,5;4,5\n", after = "a;b;neu\n1,5;2,5;5,5\n3,5;4,5;6,5\n";
    const table = await fromLink(before);
    await asBefore(table, before);
    expect((await stored(table)).names).toEqual(["column0", "column1", "column2"]);
    remote = after;
    expect((await stored(await refreshTable(testAccountScope(), table.name))).names).toEqual(["column0", "column1", "column2", "column3"]);
  });

  it.each([
    ["a line that names the separator, above a name the engine gives itself", "sep=;\ncolumn1;value\nA;one\nB;two\n",
      { names: ["sep=", "column1"], rows: [["column1", "value"], ["A", "one"], ["B", "two"]] }],
    ["its numbers cut at their commas, under a name the engine gives itself", "column0;b\n1,5;2,5\n3,5;4,5\n",
      { names: ["column0", "column1", "column2"], rows: [["1", "5;2", "5"], ["3", "5;4", "5"]] }],
  ])("unchanged, and keeps all columns and rows of its import, with %s", async (_, text, expected) => {
    const table = await fromLink(text);
    await asBefore(table, text);
    expect(await stored(table)).toMatchObject(expected);
    expect(await stored(await refreshTable(testAccountScope(), table.name))).toMatchObject(expected);
  });

  it("unchanged, and keeps the names of its first line where they are those the engine gives itself", async () => {
    const text = "column0;column1\n1,5;2,5\n3,5;4,5\n", expected = { names: ["column0", "column1"], rows: [["1.5", "2.5"], ["3.5", "4.5"]] };
    const table = await fromLink(text);
    expect(await stored(table)).toMatchObject(expected);
    expect(await stored(await refreshTable(testAccountScope(), table.name))).toMatchObject(expected);
  });

  it("with other names in its first line", async () => {
    const rows = "1,5;2,5\n3,5;4,5\n".repeat(6);
    const table = await fromLink(`a;b\n${rows}`);
    remote = `breite;laenge\n${rows}`;
    expect((await stored(await refreshTable(testAccountScope(), table.name))).names).toEqual(["breite", "laenge"]);
  });
});
