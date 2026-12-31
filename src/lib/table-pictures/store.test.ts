import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { retireArtifact, retirementsSettled } from "@/lib/ingest/retire";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { picturedTable, TABLE_PICTURE_WIDTHS, tablePictureName } from "./shape";
import { keepTablePicture, readTablePicture, removePicturesOfTables, sweepTablePictures, TABLE_PICTURE_FOLDER } from "./store";

let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });
const folder = () => path.join(process.env.DEZFIL_DATA_DIR!, TABLE_PICTURE_FOLDER);
const names = () => (existsSync(folder()) ? readdirSync(folder()).sort() : []);
const nameOf = (id: string, file = id, theme: "light" | "dark" = "light", width: number = TABLE_PICTURE_WIDTHS[0]) => tablePictureName({ id, file: `tables/${file}.parquet` }, theme, "ground", width);
const keep = (name: string, bytes = "picture", room?: number) => keepTablePicture([{ name, bytes: Buffer.from(bytes) }], () => {}, room);

it("names a picture by the table, its file, the theme, the ground and the width", async () => {
  expect(nameOf("a", "b", "dark", 720)).toBe("a.b.dark.ground.720.webp");
  expect(picturedTable("a.b.dark.ground.720.webp")).toEqual({ id: "a", file: "b.parquet", width: 720 });
  for (const name of ["a.webp", "a.b.dark.ground.720.webp.0a1b2c.tmp", ""]) expect(picturedTable(name)).toBeNull();
  await keep(nameOf("a"));
  expect((await readTablePicture(nameOf("a")))?.toString()).toBe("picture");
  expect(await readTablePicture(nameOf("a", "b"))).toBeNull();
});

it("writes nothing once what was drawn no longer stands", async () => {
  await expect(keepTablePicture([{ name: nameOf("a"), bytes: Buffer.from("x") }], () => { throw new Error("gone"); })).rejects.toThrow("gone");
  expect(names()).toEqual([]);
});

it("removes a retired file's pictures and no other's", async () => {
  for (const name of [nameOf("a", "old"), nameOf("a", "old", "dark", 720), nameOf("a", "new"), nameOf("b", "older")]) await keep(name);
  retireArtifact(path.join(process.env.DEZFIL_DATA_DIR!, "tables/old.parquet"));
  await retirementsSettled();
  expect(names()).toEqual([nameOf("a", "new"), nameOf("b", "older")]);
});

it("removes the pictures of an erased account's tables", async () => {
  for (const name of [nameOf("a", "one"), nameOf("a", "two"), nameOf("ab"), nameOf("b")]) await keep(name);
  await removePicturesOfTables(["a", "c"]);
  expect(names()).toEqual([nameOf("ab"), nameOf("b")]);
  await removePicturesOfTables([]);
  expect(names()).toHaveLength(2);
});

it("lets the oldest go once all together take more than their room", async () => {
  for (const [i, id] of ["a", "b", "c"].entries()) { await keep(nameOf(id), "1234567890"); utimesSync(path.join(folder(), nameOf(id)), i + 1, i + 1); }
  await keep(nameOf("d"), "1234567890", 25);
  expect(names()).toEqual([nameOf("c"), nameOf("d")]);
});

it("keeps at the start only what a table still has", async () => {
  const table = await stored("SELECT 1 AS id"), file = path.basename(table.file, ".parquet");
  mkdirSync(folder(), { recursive: true });
  for (const name of [nameOf(table.id, file), nameOf(table.id, "before"), nameOf("gone"), `${nameOf(table.id, file)}.0a1b2c.tmp`, "else"]) writeFileSync(path.join(folder(), name), "x");
  // A version before this one made them in other widths, which nobody asks for now.
  for (const width of [272, 544]) writeFileSync(path.join(folder(), nameOf(table.id, file, "light", width)), "x");
  const made = TABLE_PICTURE_WIDTHS.map((width) => nameOf(table.id, file, "light", width));
  for (const name of made) writeFileSync(path.join(folder(), name), "x");
  await sweepTablePictures();
  expect(names()).toEqual(made.sort());
});
