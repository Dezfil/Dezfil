import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import { headOf, scratchFor, tailOf } from "./file-reader";
import { lastOwnValue, ownValue, RefusedFile } from "./json-system";

/** An object in a JSON file that stands in no other: where it begins and
 * ends, whether it does, and its bytes where they are kept. One that is not
 * `whole` is the last that is told of: an object without an end, or `none` at
 * all. */
interface JsonText { at: number; end: number; is: "whole" | "open" | "none"; bytes: Buffer }

const QUOTE = 0x22, BACKSLASH = 0x5c, MARK = [0xef, 0xbb, 0xbf], RECORD = 0x1e;
/** What may stand between two of them: white space, and the sign that begins
 * a record of a JSON text sequence. */
const BETWEEN = new Set([0, 9, 10, 13, 32, RECORD]);

/** The objects of a file, one after the other. Only brackets and quotes are
 * looked at: whether it is JSON is for the reader to say. */
async function* textsOf(file: string, keep: boolean): AsyncGenerator<JsonText> {
  let depth = 0, quoted = false, escaped = false, begun = 0, before = 0, kept: Buffer[] = [];
  for await (const piece of createReadStream(file, { highWaterMark: 1024 * 1024, signal: currentTrustedOperation()?.signal }) as AsyncIterable<Buffer>) {
    let from = 0;
    for (let i = 0; i < piece.length; i++) {
      const sign = piece[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (sign === BACKSLASH) escaped = true;
        else if (sign === QUOTE) quoted = false;
      } else if (depth && sign === QUOTE) quoted = true;
      else if (sign === 0x7b || depth && sign === 0x5b) {
        if (!depth++) [begun, from] = [before + i, i];
      } else if (depth && (sign === 0x7d || sign === 0x5d)) {
        if (--depth) continue;
        yield { at: begun, end: before + i + 1, is: "whole", bytes: keep ? Buffer.concat([...kept, piece.subarray(from, i + 1)]) : piece.subarray(0, 0) };
        kept = [];
      } else if (!depth && !BETWEEN.has(sign) && MARK[before + i] !== sign) {
        yield { at: before + i, end: before + i, is: "none", bytes: piece.subarray(0, 0) };
        return;
      }
    }
    if (depth && keep) kept.push(piece.subarray(from));
    before += piece.length;
  }
  if (depth) yield { at: begun, end: before, is: "open", bytes: Buffer.concat(kept) };
}

/** The line of a file that a byte is in, for a sentence. */
async function lineOf(file: string, at: number): Promise<string> {
  let line = 1;
  if (at) for await (const piece of createReadStream(file, { end: at - 1, signal: currentTrustedOperation()?.signal }) as AsyncIterable<Buffer>)
    for (let i = piece.indexOf(10); i >= 0; i = piece.indexOf(10, i + 1)) line++;
  return line.toLocaleString("en-US");
}
const withoutEnd = async (file: string, { at }: JsonText) => new RefusedFile(`what begins in line ${await lineOf(file, at)} has no end: the file is cut off or damaged there`);

/** What the reader takes and JSON does not, and what stands for it here: a
 * number that is none, a sign that a text wants written out, a comma too many,
 * and a number with a nought too many or none. */
const TAKEN: [RegExp, string][] = [[/\b(?:nan|infinity)\b/gi, "0"], [/[\0-\x1f]/g, " "], [/,(?=\s*[}\]])/g, ""], [/([[:,]\s*-?)0+(?=\d)/g, "$1"], [/(\d)\.(?!\d)/g, "$1"], [/([[:,]\s*-?)\.(?=\d)/g, "$10."]];
/** Whether it is written as the reader takes it. */
function isJson({ bytes }: JsonText): boolean {
  try { JSON.parse(TAKEN.reduce((text, [taken, written]) => text.replace(taken, written), bytes.toString())); return true; } catch { return false; }
}
const notJson = async (file: string, { at }: JsonText) => new RefusedFile(`what begins in line ${await lineOf(file, at)} is not written as JSON: correct or remove it`);

const SHAPES = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"].map((shape) => `"${shape}"`));

/** A file of features one after the other, a line each or not, as one list in
 * a copy, and how many they are. The reader leaves out what it cannot read of
 * such a file and says nothing, and it holds all of it in memory many times
 * over. A list it reads feature by feature, or refuses. Null for a file with
 * one object, which is left as it is. The copy ends with the operation. */
export async function asOneList(file: string): Promise<{ file: string; features: number } | null> {
  const first: JsonText[] = [];
  for await (const text of textsOf(file, false)) if (first.push(text) === 2) break;
  const head = await headOf(file, 1_000_000), record = head.replace(/^\xef\xbb\xbf/, "").charCodeAt(0) === RECORD;
  if (first[0]?.is !== "whole" || first.length < 2 && !record) return null;
  // The first may be long and say only at its end what it is, as in a file whose names are sorted.
  const kind = ownValue(head, "type") ?? lastOwnValue(await tailOf(file, 1_000_000, first[0].end), "type"), a = (one: string | null) => one === '"Feature"' || SHAPES.has(one!);
  if (first.length === 2 && !a(kind)) throw new RefusedFile(`something else begins in line ${await lineOf(file, first[1].at)}, behind the end of what it holds: save that as a file of its own, or remove it`);
  const copy = path.join(await scratchFor(file), "list.geojson");
  let features = 0;
  try {
    await pipeline(async function* () {
      let pieces: Buffer[] = [], size = 0;
      const put = (piece: Buffer | string) => { const bytes = typeof piece === "string" ? Buffer.from(piece, "latin1") : piece; pieces.push(bytes); size += bytes.length; };
      for await (const text of textsOf(file, true)) {
        if (text.is === "open") throw await withoutEnd(file, text);
        const written = text.bytes.toString("latin1"), type = ownValue(written, "type");
        if (text.is === "whole" && !a(type) && !isJson(text)) throw await notJson(file, text);
        if (text.is === "none" || !a(type)) throw new RefusedFile(`what begins in line ${await lineOf(file, text.at)} is no feature: correct or remove it`);
        // The reader asks the list for its system, and not each feature.
        const crs = features ? null : ownValue(written, "crs");
        put(features++ ? "," : `{"type":"FeatureCollection",${crs === null ? "" : `"crs":${crs},`}"features":[`);
        if (type === '"Feature"') put(text.bytes);
        else { put('{"type":"Feature","properties":null,"geometry":'); put(text.bytes); put("}"); }
        if (size < 256 * 1024) continue;
        yield Buffer.concat(pieces);
        [pieces, size] = [[], 0];
      }
      put("]}");
      yield Buffer.concat(pieces);
    }, createWriteStream(copy), { signal: currentTrustedOperation()?.signal });
  } catch (error) {
    currentTrustedOperation()?.assertCanCommit();
    throw error;
  }
  return { file: copy, features };
}

/** Why the reader could not read a file, where the file itself shows it: an
 * object without an end, or one of several that is not written as JSON. */
export async function whereBroken(file: string, several: boolean): Promise<RefusedFile | null> {
  for await (const text of textsOf(file, several)) {
    if (text.is === "open") return withoutEnd(file, text);
    if (several && !isJson(text)) return notJson(file, text);
  }
  return null;
}
