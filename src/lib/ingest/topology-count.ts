import { createReadStream } from "node:fs";
import { currentTrustedOperation } from "@/lib/trusted-operation";

/** An object of a TopoJSON: its name, how many shapes it says it `holds`, and
 * whether a point in it has a height. */
export interface TopologyObject { name: string; collection: boolean; holds: number; heights: boolean }

const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c, COLON = 0x3a, MINUS = 0x2d;
/** As much of a text as anything is asked about. */
const ROOM = 256;
/** What JSON has outside of its texts, beside brackets, commas and colons. */
const plain = (sign: number) => sign <= 0x20 || sign >= 0x30 && sign <= 0x39 || sign >= 0x41 && sign <= 0x5a || sign >= 0x61 && sign <= 0x7a || sign === MINUS || sign === 0x2b || sign === 0x2e;

function nameOf(written: string): string {
  const text = Buffer.from(written, "latin1").toString();
  try { return String(JSON.parse(`"${text}"`)); } catch { return text; }
}

/** The objects of a TopoJSON in their order, and whether a line of it has
 * heights. The file goes by a piece at a time and nothing of it is kept, so its
 * size does not matter. Null where it is not written as JSON and cannot be
 * told. */
export async function topologyOf(file: string): Promise<{ objects: TopologyObject[]; heights: boolean } | null> {
  const objects: TopologyObject[] = [];
  // Of each bracket that is open: whether it is a list, the member it is at,
  // the values before this one, and whether this one is still to begin.
  const list = [false], member = [""], before = [0], blank = [false];
  let depth = 0, heights = false, quoted = false, escaped = false, said = "";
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
          if (depth === 3 && member[1] === "objects" && member[3] === "type") objects.at(-1)!.collection = said === "GeometryCollection";
        }
        continue;
      }
      if (sign === COLON) {
        member[depth] = nameOf(said);
        if (depth === 2 && member[1] === "objects") objects.push({ name: member[2], collection: false, holds: 0, heights: false });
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
        if (depth === 4 && member[1] === "objects" && member[3] === "geometries") objects.at(-1)!.holds++;
        // A position with a height has a number in the third place, and several
        // positions a list.
        if (before[depth] === 2 && (sign === MINUS || sign >= 0x30 && sign <= 0x39)) {
          if (member[1] === "arcs") heights ||= depth === 4;
          else if (member[1] === "objects" && member[depth - 1] === "coordinates") objects.at(-1)!.heights = true;
        }
      }
      if (sign === QUOTE) [quoted, said, from] = [true, "", i + 1];
      else if (opens) {
        depth++;
        [list[depth], member[depth], before[depth], blank[depth]] = [sign === 0x5b, "", 0, true];
      }
    }
    if (quoted && said.length < ROOM) said += piece.toString("latin1", from, from + ROOM - said.length);
  }
  return depth || quoted ? null : { objects, heights };
}
