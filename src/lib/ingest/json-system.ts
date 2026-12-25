import { createReadStream } from "node:fs";
import { crsReferencesFile, typeReferencesFile } from "@/lib/query/crs-policy";
import { currentTrustedOperation } from "@/lib/trusted-operation";

/** A file refused by the app itself, in words for its owner. */
export class RefusedFile extends Error {}

/** What a JSON file is told whose coordinate system is not in the file itself. */
const NOT_NAMED = 'its coordinate system is a link, names a file, or is not clear. It has to be named itself, such as "EPSG:4326"';
/** What any other file is told: a code alone, written into it, is not read.
 * A Shapefile without its projection file is taken for WGS 84, which its owner
 * can change. */
const NOT_CLEAR = "its coordinate system names a file, or is not clear. Export it again in a system with a code, such as EPSG:4326";
export const notClear = (format: string) => new RefusedFile(format === "geojson" ? NOT_NAMED : format === "shapefile" ? `${NOT_CLEAR}, or take the .prj file out of the zip and choose the projection on the dataset's page` : NOT_CLEAR);

/** Refuses a file by its columns' types, which say its systems. */
export function requireNamedSystems(format: string, columns: { type: string }[]): void {
  if (columns.some(({ type }) => typeReferencesFile(type))) throw notClear(format);
}

/** A member's name in every spelling the reader takes for one: in capitals,
 * its letters by number. */
const spelled = (name: string) => [...name].map((letter) => {
  const capital = letter.toUpperCase().charCodeAt(0);
  return `(?:${letter}|\\\\u00(?:${capital.toString(16)}|${(capital + 32).toString(16)}))`;
}).join("");
/** The members that say a file's coordinate system, GeoJSON's and ArcGIS's, in
 * either quotes or ended by a null. */
const SYSTEM = new RegExp(`(["'])(?:(${spelled("crs")})|${spelled("spatialReference")})(?:(["'])|\\\\u0000|\0)`, "gi");
/** The kinds of system in a GeoJSON that say where it is to be found, by how they
 * begin. */
const ELSEWHERE = /^(?:url|link)/i;
/** Room for the longest of those, and for what a file says of a system. */
const SYSTEM_NAME = 128, SYSTEM_ROOM = 16 * 1024;

/** What a file's members of each name say. */
export interface NamedSystems { crs: string[]; spatialReference: string[] }
/** More systems than a file has. */
export const MANY = 8;

/** A JSON file names its coordinate system itself. One whose system is a link
 * or names a file is refused, and so is one whose system is not clear. The whole
 * file is looked over, piece by piece: a `crs` may stand behind the features,
 * and in any one geometry. Where it stands is not asked, and one of a kind the
 * reader does not know passes: a property may have that name. What each of them says comes back, as it is written,
 * each once and no more than `MANY` and one of a kind. */
export async function requireNamedSystem(file: string): Promise<NamedSystems> {
  const operation = currentTrustedOperation(), said = { crs: new Set<string>(), spatialReference: new Set<string>() };
  let text = "";
  try {
    for await (const piece of createReadStream(file, { highWaterMark: 256 * 1024, signal: operation?.signal }) as AsyncIterable<Buffer>)
      text = lookOver(text + piece.toString("latin1"), false, said);
    lookOver(text, true, said);
  } catch (error) {
    operation?.assertCanCommit();
    throw error;
  }
  return { crs: [...said.crs], spatialReference: [...said.spatialReference] };
}

/** Looks a piece of a file over, and returns the end of it that only the next
 * piece makes clear. */
function lookOver(text: string, last: boolean, said: { crs: Set<string>; spatialReference: Set<string> }): string {
  let seen = 0;
  for (const found of text.matchAll(SYSTEM)) {
    seen = found.index + found[0].length;
    if (!last && text.length - seen < SYSTEM_ROOM) return text.slice(found.index);
    const system = found[3] ? systemBehind(text.slice(seen, seen + SYSTEM_ROOM), found[1] === '"', !found[2]) : null;
    if (system === null) throw notClear("geojson");
    const its = found[2] ? said.crs : said.spatialReference;
    if (system && its.size <= MANY) its.add(system);
  }
  return text.slice(Math.max(seen, text.length - SYSTEM_NAME));
}

/** The object behind such a name, empty where there is none, or null where it
 * is not plainly a system named in the file. A system has none inside it. */
function systemBehind(behind: string, strict: boolean, arcgis: boolean): string | null {
  const [before, colon, sign] = /^\s*(:?)\s*(.?)/s.exec(behind)!;
  if (sign === "/" || !sign && behind.length === SYSTEM_ROOM) return null;
  if (!colon) return !strict || /^[,}\]]?$/.test(sign) ? "" : null;
  if (sign !== "{") return "";
  try {
    const written = objectAt(behind, before.length - 1);
    if (written.search(SYSTEM) >= 0) return null;
    let members = -1;
    const system: unknown = JSON.parse(Buffer.from(written, "latin1").toString(), function (this: unknown, _, member: unknown) {
      if (!Array.isArray(this)) members++;
      return member;
    });
    // Of a member that stands there twice nobody can tell which one is meant.
    if ([...written.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/gs)].filter(([, its]) => its).length !== members) return null;
    // Every member that can say a system is looked at, whatever its kind.
    const from = arcgis ? [system] : membersOf(system, "properties"), says = arcgis ? ["wkt", "wkid", "latestwkid"] : ["name", "code", "urn"];
    if (!arcgis && membersOf(system, "type").some((kind) => ELSEWHERE.test(String(kind)))) return null;
    return from.flatMap((its) => says.flatMap((name) => membersOf(its, name))).some((said) => crsReferencesFile(typeof said === "string" ? said : JSON.stringify(said), true)) ? null : written;
  } catch {
    return null;
  }
}

/** What an object has under a name, in capitals or ended by a null too. */
function membersOf(value: unknown, name: string): unknown[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).filter(([key]) => key.split("\0", 1)[0].toLowerCase() === name).map(([, member]) => member);
}

/** The text of the object that begins at `from`, or none where it does not end. */
export function objectAt(text: string, from: number): string {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const sign = text[at];
    if (sign === '"') {
      for (at++; at < text.length && text[at] !== '"'; at++) if (text[at] === "\\") at++;
    } else if (sign === "{") depth++;
    else if (sign === "}" && --depth === 0) return text.slice(from, at + 1);
  }
  return "";
}

/** Where the members of a file's root object with this name end, in its head. */
export function* ownMembers(head: string, name: string): Generator<number> {
  let depth = 0;
  for (let at = 0; at < head.length; at++) {
    const sign = head[at];
    if (sign === '"') {
      const from = at++;
      while (at < head.length && head[at] !== '"') at += head[at] === "\\" ? 2 : 1;
      if (depth === 1 && head.slice(from, at + 1) === `"${name}"`) yield at + 1;
    } else if (sign === "{" || sign === "[") depth++;
    else if ((sign === "}" || sign === "]") && --depth === 0) return;
  }
}

/** What a member of a file's root object says, as it is written: an object, or
 * a plain value. Null where the head holds none, or one that says nothing. */
export function ownValue(head: string, name: string): string | null {
  for (const at of ownMembers(head, name)) {
    const text = valueAt(head, at);
    if (text !== undefined) return text;
  }
  return null;
}
/** What stands behind a member's name, null where that says nothing. */
function valueAt(text: string, at: number): string | null | undefined {
  const [before, value] = /^\s*:\s*(\{|"(?:[^"\\]|\\.){0,4000}"|\[[^\]]{0,4000}\]|[^\s",{}[\]]{1,40})/s.exec(text.slice(at, at + SYSTEM_ROOM)) ?? [];
  if (before === undefined) return undefined;
  const written = value === "{" ? objectAt(text.slice(at, at + SYSTEM_ROOM), before.length - 1) : value!;
  return written === "null" ? null : written;
}

/** The same for a member near the end of a file, of which only that is at hand.
 * One of the root object has one bracket more behind it that closes than open. */
export function lastOwnValue(tail: string, name: string): string | null {
  for (const found of [...tail.matchAll(new RegExp(`"${name}"(?=\\s*:)`, "g"))].slice(-MANY)) {
    const at = found.index + found[0].length;
    if (depthBehind(tail, at) === -1) return valueAt(tail, at) ?? null;
  }
  return null;
}
function depthBehind(text: string, from: number): number {
  let depth = 0;
  for (let at = from; at < text.length; at++) {
    const sign = text[at];
    if (sign === '"') for (at++; at < text.length && text[at] !== '"'; at++) { if (text[at] === "\\") at++; }
    else if (sign === "{" || sign === "[") depth++;
    else if (sign === "}" || sign === "]") depth--;
  }
  return depth;
}
