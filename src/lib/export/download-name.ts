import { plainLetters } from "@/lib/plain-name";

/**
 * File names of what the product hands out, made from the names people give
 * their maps, tables and results. They keep the letters of every script; what
 * a file system or a header could take for its own (separators, quotes,
 * control and direction marks) becomes a space. This module needs nothing of
 * the server: the page names the images it saves by it as well.
 */

/** The most bytes of a name, so that an ending and a number still fit into
 * the 255 a file system gives a name. */
const NAME_BYTES = 200;

/** The text up to a number of bytes, never cut inside a letter. */
export function cutToBytes(text: string, bytes = NAME_BYTES): string {
  const encoder = new TextEncoder();
  let used = 0, kept = "";
  for (const letter of text) {
    used += encoder.encode(letter).length;
    if (used > bytes) return kept;
    kept += letter;
  }
  return kept;
}

/** Letters, their marks and digits of any script, and the two joiners that
 * some scripts write inside a word. */
export const NAME_LETTERS = "\\p{L}\\p{M}\\p{N}\\u200c\\u200d";
const FOREIGN = new RegExp(`[^${NAME_LETTERS}._ -]+`, "gu");

/** The download's file name for a name a person gave, with its ending;
 * `fallback` where nothing of the name can stay. */
export function downloadName(name: string, ext: string, fallback: string): string {
  const base = cutToBytes(name.normalize("NFC").replace(FOREIGN, " ").replace(/\s+/g, " ").replace(/^[. ]+/, "")).trim();
  return `${base || fallback}.${ext}`;
}

/**
 * The header that makes an answer a file of this name. A header's plain form
 * takes only ASCII, so a name with other letters is sent twice: spelled
 * without them for a program that reads no other form, and whole, encoded,
 * for every browser. Whatever the name holds, neither form can end early.
 */
export function attachment(filename: string): string {
  const plain = plainLetters(filename).replace(/[^A-Za-z0-9._ -]/g, "_");
  if (plain === filename) return `attachment; filename="${plain}"`;
  const whole = encodeURIComponent(filename.toWellFormed())
    .replace(/[!'()*~]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${whole}`;
}

/** The file name such a header carries, the whole one where it is there. */
export function attachmentName(disposition: string | null): string | null {
  const whole = /filename\*=UTF-8''([^;\s]+)/i.exec(disposition ?? "")?.[1];
  if (whole) {
    try { return decodeURIComponent(whole); }
    catch { /* A broken encoding: the plain form says it. */ }
  }
  return /filename="([^"]+)"/.exec(disposition ?? "")?.[1] ?? null;
}
