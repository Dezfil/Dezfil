import { createReadStream } from "node:fs";
import { currentTrustedOperation } from "@/lib/trusted-operation";

/** What a TopoJSON says it holds: how many objects, the names of the first of
 * them, and the first collection with a list of shapes, by its place among the
 * objects and the shapes it `holds`. A point may have a height, in that
 * collection or in any object, and so may a line. */
export interface TopologyCount {
  objects: number;
  names: string[];
  first: { at: number; holds: number; heights: boolean } | null;
  heights: { points: boolean; lines: boolean };
}

/** The names that are kept: the five that are told, and the first collection's
 * among them. */
const NAMES = 6;
/** Brackets in one another, more than any TopoJSON has. */
const DEEPEST = 200;
const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c, COLON = 0x3a, MINUS = 0x2d;
/** As much of a text as anything is asked about. */
const ROOM = 256;
/** What JSON has outside of its texts, beside brackets, commas and colons. */
const plain = (sign: number) => sign <= 0x20 || sign >= 0x30 && sign <= 0x39 || sign >= 0x41 && sign <= 0x5a || sign >= 0x61 && sign <= 0x7a || sign === MINUS || sign === 0x2b || sign === 0x2e;

function nameOf(written: string): string {
  if (!/[\\\x80-\xff]/.test(written)) return written;
  const text = Buffer.from(written, "latin1").toString();
  try { return String(JSON.parse(`"${text}"`)); } catch { return text; }
}

/** Counts a TopoJSON while the file goes by, a piece at a time. It keeps a few
 * names and numbers, whatever the file holds. Null where it is not written as
 * JSON, or its brackets go too deep, and it cannot be told. */
export async function topologyOf(file: string): Promise<TopologyCount | null> {
  const found: TopologyCount = { objects: 0, names: [], first: null, heights: { points: false, lines: false } };
  // The object that is open: whether it calls itself a collection, and whether
  // it has a list of shapes. The reader passes one without a list by.
  let collection = false, listed = false, holds = 0, high = false;
  // Of each bracket that is open: whether it is a list, the member it is at,
  // the values before this one, and whether this one is still to begin.
  const list = [false], member = [""], before = [0], blank = [false];
  let depth = 0, quoted = false, escaped = false, said = "";
  for await (const piece of createReadStream(file, { highWaterMark: 1024 * 1024, signal: currentTrustedOperation()?.signal }) as AsyncIterable<Buffer>) {
    let from = 0;
    for (let i = 0; i < piece.length; i++) {
      const sign = piece[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (sign === BACKSLASH) escaped = true;
        else if (sign === QUOTE) {
          quoted = false;
          said += piece.toString("latin1", from, Math.min(i, from + ROOM - said.length));
          if (depth === 3 && member[1] === "objects" && member[3] === "type") collection = said === "GeometryCollection";
        }
        continue;
      }
      if (sign === COLON) {
        member[depth] = nameOf(said);
        if (depth === 2 && member[1] === "objects") {
          if (found.objects++ < NAMES) found.names.push(member[2]);
          [collection, listed, holds, high] = [false, false, 0, false];
        }
        continue;
      }
      if (sign === COMMA) {
        member[depth] = "";
        before[depth]++;
        blank[depth] = true;
        continue;
      }
      if (sign === 0x7d || sign === 0x5d) {
        if (--depth < 0) return null;
        if (depth === 2 && member[1] === "objects") {
          found.heights.points ||= high;
          if (collection && listed) found.first ??= { at: found.objects - 1, holds, heights: high };
        }
        continue;
      }
      const opens = sign === 0x7b || sign === 0x5b;
      if (!opens && sign !== QUOTE && !plain(sign)) {
        // The mark that a file may begin with.
        if (!depth && sign >= 0x80) continue;
        return null;
      }
      if (list[depth] && blank[depth] && sign > 0x20) {
        blank[depth] = false;
        if (depth === 4 && member[1] === "objects" && member[3] === "geometries") holds++;
        // A position with a height has a number in the third place, and several
        // positions a list.
        if (before[depth] === 2 && (sign === MINUS || sign >= 0x30 && sign <= 0x39)) {
          if (member[1] === "arcs") found.heights.lines ||= depth === 4;
          else if (member[1] === "objects" && member[depth - 1] === "coordinates") high = true;
        }
      }
      if (sign === QUOTE) [quoted, said, from] = [true, "", i + 1];
      else if (opens) {
        if (++depth > DEEPEST) return null;
        if (depth === 4 && sign === 0x5b && member[1] === "objects" && member[3] === "geometries") listed = true;
        [list[depth], member[depth], before[depth], blank[depth]] = [sign === 0x5b, "", 0, true];
      }
    }
    if (quoted && said.length < ROOM) said += piece.toString("latin1", from, from + ROOM - said.length);
  }
  return depth || quoted ? null : found;
}
