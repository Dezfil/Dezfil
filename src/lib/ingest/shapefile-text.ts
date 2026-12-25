import { isAscii, isUtf8 } from "node:buffer";
import { createReadStream } from "node:fs";
import { open, readdir } from "node:fs/promises";
import path from "node:path";
import { shown } from "./engine-words";
import { RefusedFile } from "./json-system";
import { ident, lit } from "./sql";

/** The files of a Shapefile, by their endings in small letters. */
export async function shapefileParts(shp: string): Promise<Map<string, string>> {
  const folder = path.dirname(shp), stem = path.parse(shp).name;
  return new Map((await readdir(folder)).filter((name) => path.parse(name).name === stem).map((name) => [path.extname(name).toLowerCase(), path.join(folder, name)]));
}

/** The mark of a deleted row, at its start. */
const DELETED = 0x2a;
/** What the bytes from 128 on stand for in the pages of DOS. The platform
 * knows the others. */
const DOS: Record<string, string> = {
  437: "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0",
  850: "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0",
  852: "ÇüéâäůćçłëŐőîŹÄĆÉĹĺôöĽľŚśÖÜŤťŁ×čáíóúĄąŽžĘę¬źČş«»░▒▓│┤ÁÂĚŞ╣║╗╝Żż┐└┴┬├─┼Ăă╚╔╩╦╠═╬¤đĐĎËďŇÍÎě┘┌█▄ŢŮ▀ÓßÔŃńňŠšŔÚŕŰýÝţ´\u00ad˝˛ˇ˘§÷¸°¨˙űŘř■\u00a0",
};
/** The page a table names by a number in its head. */
const LANGUAGES: [page: string, ...numbers: number[]][] = [
  ["437", 1, 11, 13, 15, 17, 21, 24, 25, 27], ["850", 2, 10, 14, 16, 18, 20, 22, 26, 29, 37, 55], ["852", 31, 34, 35, 64, 100, 135], ["866", 38, 101],
  ["1252", 3, 87, 88, 89], ["1250", 200], ["1251", 201], ["1254", 202], ["1253", 203], ["1257", 204], ["874", 80, 124], ["10000", 4], ["10007", 150],
  ["932", 19, 123], ["936", 77, 122], ["949", 78, 121], ["950", 79, 120], ["865", 8, 23, 102], ["863", 28, 108], ["860", 36], ["861", 103], ["737", 106, 134], ["857", 107, 136], ["895", 104], ["620", 105], ["10029", 151],
];

/** The page a .cpg file names, as a number or by its name, or null where that
 * is not clear. */
function named(word: string): string | null {
  if (/utf-?8|65001/i.test(word)) return "utf-8";
  const iso = /8859[\s_-]*(\d{1,2})|latin[\s_-]?(1)$/i.exec(word);
  return iso ? `iso-8859-${Number(iso[1] ?? iso[2])}` : /\d{3,5}/.exec(word)?.[0] ?? null;
}

/** What the bytes from 128 on stand for in a page, or null for one that is not read. */
function upperHalf(page: string): string | null {
  if (Object.hasOwn(DOS, page)) return DOS[page];
  const label = { 866: "ibm866", 10000: "macintosh", 10007: "x-mac-cyrillic" }[page] ?? (/^(?:125\d|874)$/.test(page) ? `windows-${page}` : page);
  try {
    if (/^(?:ibm|mac|x-mac|windows|iso)/.test(label)) return new TextDecoder(label).decode(Uint8Array.from({ length: 128 }, (_, i) => 128 + i));
  } catch { /* none the platform knows */ }
  return null;
}

/** Where a sign begins that the end of a text cuts off, or -1 where it ends
 * with a whole one. The first byte of a sign says how many it has. */
function cutAt(text: Buffer): number {
  let at = text.length - 1;
  while (at > text.length - 4 && at > 0 && (text[at] & 0xc0) === 0x80) at--;
  const bytes = text[at] < 0xc2 || text[at] > 0xf4 ? 1 : text[at] < 0xe0 ? 2 : text[at] < 0xf0 ? 3 : 4;
  return at + bytes > text.length ? at : -1;
}

interface Texts {
  /** How many texts have bytes from 128 on, how many of those are UTF-8, and
   * how many would be but for a sign that the column's width cuts off. */
  upper: number; utf8: number; cut: number;
  /** Whether a text that is cut has whole signs of UTF-8 before that. */
  sure: boolean;
  /** The language the table's head names. */
  language: number;
}

/** The texts of a table, with the names of its columns. Only the rows its head
 * counts are asked, and none that is marked deleted. With `mend`, signs that
 * are cut off are taken out of the table: it has to be a copy of our own. */
async function textsOf(dbf: string, mend = false): Promise<Texts> {
  const found: Texts = { upper: 0, utf8: 0, cut: 0, sure: false, language: 0 }, file = await open(dbf, mend ? "r+" : "r");
  let changed = false;
  const see = (text: Buffer, blank: number, full = true) => {
    if (isAscii(text)) return;
    found.upper++;
    if (isUtf8(text)) { found.utf8++; return; }
    const at = full ? cutAt(text) : -1, whole = text.subarray(0, at);
    if (at < 0 || !isUtf8(whole)) return;
    found.cut++;
    found.sure ||= !isAscii(whole);
    if (mend) { text.fill(blank, at); changed = true; }
  };
  try {
    const head = Buffer.alloc(65536), { bytesRead } = await file.read(head, 0, head.length, 0);
    const start = head.readUInt16LE(8), size = head.readUInt16LE(10), end = start + size * head.readUInt32LE(4), texts: [from: number, to: number][] = [];
    let from = 1;
    found.language = head[29];
    for (let at = 32; at + 32 < start && head[at] !== 13; at += 32) {
      const name = head.subarray(at, at + 11), stop = name.indexOf(0), length = head[at + 16];
      see(name.subarray(0, stop < 0 ? 11 : stop), 0, stop < 0 || stop === 10);
      if (head[at + 11] === 0x43) texts.push([from, from + length]);
      from += length;
    }
    if (changed) await file.write(head, 0, bytesRead, 0);
    // Columns that reach past their row are for the reader to refuse.
    if (from > size || !texts.length || end === start) return found;
    let rest: Buffer = Buffer.alloc(0), at = start;
    for await (const piece of createReadStream(dbf, { start, end: end - 1 }) as AsyncIterable<Buffer>) {
      const rows = rest.length ? Buffer.concat([rest, piece]) : piece, whole = rows.length - rows.length % size;
      changed = false;
      if (!isAscii(rows.subarray(0, whole))) {
        for (let row = 0; row < whole; row += size) if (rows[row] !== DELETED && !isAscii(rows.subarray(row, row + size))) for (const [from, to] of texts) see(rows.subarray(row + from, row + to), 0x20);
      }
      if (changed) await file.write(rows, 0, whole, at);
      rest = rows.subarray(whole);
      at += whole;
    }
  } finally { await file.close(); }
  return found;
}

const FIRST = 128, byte = (i: number) => String.fromCharCode(FIRST + i);

/** How a Shapefile's text is read: the encoding the reader is told, and what
 * makes the signs of the page out of what it gives. */
export interface Page { encoding: "UTF-8" | "ISO-8859-1"; sign: (text: string) => string; column: (name: string) => string }

/** What a .cpg file says: the name of a page, for which its start has room. */
async function wordIn(cpg: string): Promise<string> {
  const file = await open(cpg);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(100), 0, 100, 0);
    return buffer.toString("latin1", 0, bytesRead).replaceAll("\0", "").trim();
  } finally { await file.close(); }
}

/** How to read a Shapefile's text. Null where it has none but plain letters.
 * Text that is all UTF-8 is read as that, whatever page the file names. A sign
 * that a column's width cuts off is taken out of the file, which is the import's
 * own copy: nothing can read it. For any other page the reader is told
 * ISO-8859-1, with which it gives each byte as the sign of that number. Text that
 * names no page is then taken for the page of Windows in Western Europe. */
export async function pageOf(shp: string): Promise<Page | null> {
  const parts = await shapefileParts(shp), dbf = parts.get(".dbf"), cpg = parts.get(".cpg");
  if (!dbf) return null;
  const texts = await textsOf(dbf), word = cpg ? await wordIn(cpg) : "";
  if (!texts.upper) return null;
  // The last sign of a text in another page can look like one that is cut off.
  if (texts.utf8 + texts.cut === texts.upper && (texts.utf8 || texts.sure || named(word) === "utf-8")) {
    if (texts.cut) await textsOf(dbf, true);
    return { encoding: "UTF-8", sign: (text) => text, column: ident };
  }
  // Words that name none leave it to the table's head, and so does no word.
  const silent = /^(?:system|ansi|oem)?$/i.test(word), language = LANGUAGES.find(([, ...numbers]) => numbers.includes(texts.language))?.[0];
  const page = !silent ? named(word) : texts.language ? language ?? null : texts.utf8 * 2 > texts.upper ? "utf-8" : "1252";
  if (page === "utf-8") throw new RefusedFile("its text is not all in UTF-8, and it names no other encoding");
  const half = page && upperHalf(page);
  if (!half) throw new RefusedFile(`its text is in a code page Dezfil does not read, ${silent ? page ?? `number ${texts.language} in its table` : shown(word)}: save the file with UTF-8`);
  const other = [...half].flatMap((sign, i) => sign === byte(i) ? [] : [i]);
  const from = lit(other.map(byte).join("")), to = lit(other.map((i) => half[i]).join(""));
  return {
    encoding: "ISO-8859-1",
    sign: (text) => text.replace(/[\x80-\xff]/g, (sign) => half[sign.charCodeAt(0) - FIRST]),
    // Plain letters are the most, and are passed on as they are.
    column: (name) => `CASE WHEN strlen(${ident(name)}) = length(${ident(name)}) THEN ${ident(name)} ELSE translate(${ident(name)}, ${from}, ${to}) END`,
  };
}
