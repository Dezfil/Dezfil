import { open } from "node:fs/promises";
import { RefusedFile } from "./json-system";
import { shapefileParts } from "./shapefile-text";

const number = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
/** Entries of an index that are written at once. */
const BLOCK = 8192;

/** A yes or no is one letter in the table. The reader makes true or false of
 * it, and false of a letter it does not know. The letters are kept as they
 * stand: such a column is marked as text in the head of the table, which has to
 * be a copy of the import's own. */
export async function keepLetters(shp: string): Promise<void> {
  const dbf = (await shapefileParts(shp)).get(".dbf");
  if (!dbf) return;
  const file = await open(dbf, "r+");
  try {
    const head = Buffer.alloc(65536), { bytesRead } = await file.read(head, 0, head.length, 0), end = Math.min(bytesRead, head.readUInt16LE(8));
    for (let at = 32; at + 32 < end && head[at] !== 13; at += 32) if (head[at + 11] === LETTER) await file.write(TEXT, 0, 1, at + 11);
  } finally {
    await file.close();
  }
}
/** The kinds of a table's columns. */
const LETTER = "L".charCodeAt(0), TEXT = Buffer.from("C");

/** A Shapefile's table and its shapes belong together row by row. Where one of
 * them ends before the other, the reader stops there and says nothing. So the
 * shorter one is filled up here, with rows that hold nothing or with no shape,
 * and what is missing comes back in words, with the part that lacks it. It is
 * written into the files, which have to be a copy of the import's own. One that
 * does not reach as far as its head says is left as it is: it is damaged, and
 * found out later. `unshaped` rows came without a shape. A file that would grow
 * by more than `room` is refused. */
export async function fillUp(shp: string, room: number): Promise<{ part: string; reason: string; grown: number; unshaped: number } | null> {
  const parts = await shapefileParts(shp), dbf = parts.get(".dbf"), shx = parts.get(".shx");
  if (!dbf || !shx) return null;
  const files = [await open(dbf, "r+")];
  try {
    files.push(await open(shx, "r+"), await open(shp, "r+"));
    const [table, index, geometry] = files, [head, places] = [Buffer.alloc(12), Buffer.alloc(100)];
    await table.read(head, 0, 12, 0);
    await index.read(places, 0, 100, 0);
    const counted = head.readUInt32LE(4), start = head.readUInt16LE(8), size = head.readUInt16LE(10), rows = Math.min(counted, Math.floor(((await table.stat()).size - start) / size));
    const shapes = Math.floor((places.readUInt32BE(24) * 2 - 100) / 8), indexed = 100 + shapes * 8;
    if (!size || rows < 0 || shapes < 0 || indexed > (await index.stat()).size) return null;
    if (rows === shapes || rows < shapes && rows < counted) return null;
    const grown = rows < shapes ? (shapes - rows) * size : (rows - shapes) * 8;
    if (grown > room) throw new RefusedFile(`its table has ${number(rows, "row")} for ${number(shapes, "shape")}: correct it, or take the .dbf file out of the zip`);
    if (rows < shapes) {
      // Whatever stands behind the last row is none.
      await table.truncate(start + rows * size);
      await table.truncate(start + shapes * size);
      head.writeUInt32LE(shapes, 4);
      await table.write(head, 0, 12, 0);
      return { part: dbf, grown, unshaped: 0, reason: `it has ${number(rows, "row")} for ${number(shapes, "shape")}: ${number(shapes - rows, "shape")} came without attributes` };
    }
    // One record that holds no shape does for all of them. Lengths and places
    // are counted in pairs of bytes.
    const end = Math.ceil((await geometry.stat()).size / 2), none = Buffer.alloc(12), length = Buffer.alloc(4);
    none.writeUInt32BE(shapes + 1, 0);
    none.writeUInt32BE(2, 4);
    await geometry.write(none, 0, 12, end * 2);
    length.writeUInt32BE(end + 6);
    await geometry.write(length, 0, 4, 24);
    const entries = Buffer.alloc(BLOCK * 8);
    for (let i = 0; i < BLOCK; i++) { entries.writeUInt32BE(end, i * 8); entries.writeUInt32BE(2, i * 8 + 4); }
    for (let row = shapes; row < rows; row += BLOCK) await index.write(entries, 0, Math.min(BLOCK, rows - row) * 8, 100 + row * 8);
    length.writeUInt32BE(50 + rows * 4);
    await index.write(length, 0, 4, 24);
    return { part: shp, grown, unshaped: rows - shapes, reason: `it has ${number(shapes, "shape")} for ${number(rows, "row")}: ${number(rows - shapes, "row")} came without a geometry` };
  } finally {
    for (const file of files) await file.close();
  }
}
