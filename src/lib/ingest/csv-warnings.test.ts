import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resetQueryInstance } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { ingestSource, toIngestResponse } from "./gdal-formats";
import { ONE_COLUMN } from "./csv-warnings";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  // A store of its own: other test files count what is in the shared one.
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb(); resetQueryInstance();
});
afterEach(async () => {
  resetQueryInstance(); closeMetadataDb();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

/** The answer as an API client and the page get it. */
async function answerOf(content: string) {
  const file = path.join(dir, "rows.csv");
  await writeFile(file, content);
  return toIngestResponse(await ingestSource(testAccountScope(), file, "rows.csv")) as { rowCount: number; skipped?: { layer: string; reason: string; imported?: true }[] };
}
const warning = (reason: string) => [{ layer: "rows.csv", reason, imported: true }];
const damaged = (separator: string) => ["name,lat,lon", "a,1", "b,3,4,5", "c", "d,5,6"].join("\n").replaceAll(",", separator);

describe("a CSV that comes out as one column", () => {
  it.each([["commas", ","], ["semicolons", ";"], ["tabs", "\t"], ["bars", "|"]])("is added with a warning when its lines look like several, separated by %s", async (_, separator) => {
    const answer = await answerOf(damaged(separator));
    expect(answer.rowCount, "every line is there").toBe(4);
    expect(answer.skipped).toEqual(warning(ONE_COLUMN));
  });
  it.each([
    ["a quote that is not closed", 'name,lat,lon\na,1\nb,"2,3\nc,4\nd,5,6,7\ne\n'],
    ["a quote that is not closed below a text with a line break", 'name,lat,lon\n"a\nb",1\nb,"2,3\nc,4\nd,5,6,7\ne\nf,1\ng,2,3,4\n'],
    ["no header", "a,1\nb,3,4,5\nc\nd,5,6\n"],
    ["line ends of Windows and a mark at the start", "\ufeffname;lat;lon\r\na;1\r\nb;3;4;5\r\nc;1\r\n"],
  ])("is warned about with %s", async (_, content) => {
    expect((await answerOf(content)).skipped).toEqual(warning(ONE_COLUMN));
  });
  it.each([
    ["words", "name\nBerlin\nParis\n"],
    ["quoted texts with commas", 'note\n"Berlin,Germany"\n"Paris,in France,Europe"\n'],
    ["a quoted header with a comma", '"City,country"\n"Berlin,Germany"\nParis\n'],
    ["sentences", "note\nBerlin, Germany\nParis, in France, Europe\nHello\n"],
    ["lists in some values", "tags\nred;blue\ngreen\nred;green;blue\nblue\n"],
    ["numbers with thousands marks", "amount\n1,234\n12\n12,345,678\n5\n"],
    ["shapes as text", "LINESTRING(1 2,3 4)\nLINESTRING(1 2,3 4,5 6)\nPOINT(1 2)\n"],
    ["a header that alone has commas", "name,lat,lon\nBerlin\nParis\nRome\n"],
    ["a header alone", "name\n"],
  ])("is not warned about when it has one column: %s", async (_, content) => {
    expect((await answerOf(content)).skipped).toBeUndefined();
  });
  it.each([
    ["line breaks in every text", '"City,country\nregion"\n"Berlin,Germany\nEurope,Earth"\n"Paris,France\nEurope,Earth"\n', 2],
    ["line breaks after a mark at the start", '\ufeff"City,country"\n"Berlin,Germany\nEurope,Earth"\n"Paris,France\nEurope,Earth"\n', 2],
    ["line breaks and doubled quotes", 'note\n"He said ""a,b""\nand, then,left"\n"x,y\nz,1"\n', 2],
    ["a bracket that is not closed", '"(City,country"\n"(Berlin,Germany"\n"(Paris,France"\n', 2],
    // The first look at the file ends within its second text.
    ["a text longer than the first look", `"City,country\nregion"\n"Berlin,Germany"\n"${"Paris,France\n".repeat(8_000)}"\n`, 2],
  ])("is not warned about for %s", async (_, content, rowCount) => {
    expect(await answerOf(content)).toEqual(expect.objectContaining({ rowCount }));
    expect((await answerOf(content)).skipped).toBeUndefined();
  });
  it("is not warned about when it has several", async () => {
    expect((await answerOf("name,lat,lon\na,1,2\nb,3,4\n")).skipped).toBeUndefined();
    expect((await answerOf("name;wert\na;1,5\nb;2,5\n")).skipped).toBeUndefined();
  });
});

describe("a CSV whose first lines do not fit the rest", () => {
  it("says how many of them are not in the table", async () => {
    const title = await answerOf("Report 2025\nname,lat\na,1\nb,2\n");
    expect([title.rowCount, title.skipped]).toEqual([2, warning("its first line is left out, because it does not fit the rest")]);
    const most = await answerOf('a,b,c\n1,2,3\n4,5\n6,"seven,8\n9,10,11,12\n');
    expect([most.rowCount, most.skipped], "the longest line stands last, and only it is read").toEqual([1, warning("its first 4 lines are left out, because they do not fit the rest")]);
  });
  it("says nothing of empty lines, and nothing where the lines are in the table after all", async () => {
    expect((await answerOf("\n\nname,lat\na,1\nb,2\n")).skipped).toBeUndefined();
    const german = await answerOf("a;b\n1,5;2,5\n3,5;4,5\n");
    expect([german.rowCount, german.skipped]).toEqual([2, undefined]);
  });
});
