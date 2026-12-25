import { createHash } from "node:crypto";
import { registerQueryStore } from "@/lib/query/retained";
import { keptWidth, SMALL_PICTURE_WIDTHS } from "./shapes";

/**
 * Small sizes of a picture that keeps none of its own. A picture this server
 * draws is kept in several widths; a template carries its picture as one
 * large PNG, half a megabyte or more, and so does a map copied from it,
 * while a card shows a fraction of that. Each size is made once from the
 * PNG, by the image library profile pictures use, and kept in this process:
 * the templates' cards ahead, when the server starts and when the catalogue
 * has been read, any other when it is first asked for. A size takes some
 * tens of milliseconds, so nothing is written to disk; a restart makes them
 * again. Who may see a picture is decided before its PNG comes here. When
 * an account is deleted all sizes are forgotten, since a map's picture may
 * be among them; whoever is left has theirs made again.
 */

/** The most bytes the kept sizes hold together: the cards of a hundred
 * templates in both themes. The one longest not asked for leaves first. */
const KEPT_MAX_BYTES = 10 * 1024 * 1024;
/** How long a request waits for a size; past it the caller answers the PNG. */
const WAIT_MS = 1_500;
/** Sizes made at the same time. Making ahead takes one after the other, so
 * a size a person waits for always finds a place. */
const PLACES = 2;
/** Larger than any card's picture; a PNG past it is not decoded. */
const MAX_PIXELS = 24_000_000;

interface Sizes {
  kept: Map<string, Buffer>;
  bytes: number;
  making: Map<string, Promise<Buffer | null>>;
  running: number;
  waiting: (() => void)[];
}

// Shared by every compiled copy of the routes that read or make a size.
const key = Symbol.for("dezfil.small-pictures");
const host = globalThis as typeof globalThis & { [key]?: Sizes };
const sizes: Sizes = host[key] ??= { kept: new Map(), bytes: 0, making: new Map(), running: 0, waiting: [] };

function forgetSmallPictures(): void {
  sizes.kept.clear();
  sizes.bytes = 0;
}
registerQueryStore({ drain: async () => { while (sizes.making.size) await Promise.all(sizes.making.values()); }, busy: () => sizes.making.size > 0, clear: forgetSmallPictures });

export const forgetSmallPicturesForTests = forgetSmallPictures;
/** The names of what is kept and of what is being made. */
export const smallPicturesForTests = (): { kept: string[]; making: string[] } => ({ kept: [...sizes.kept.keys()], making: [...sizes.making.keys()] });

async function inPlace<T>(work: () => Promise<T>): Promise<T> {
  if (sizes.running >= PLACES) await new Promise<void>((resolve) => sizes.waiting.push(resolve));
  else sizes.running += 1;
  try {
    return await work();
  } finally {
    // The place passes straight to the next in line, else it is free.
    const next = sizes.waiting.shift();
    if (next) next();
    else sizes.running -= 1;
  }
}

function keep(name: string, bytes: Buffer): void {
  sizes.kept.set(name, bytes);
  sizes.bytes += bytes.length;
  for (const [oldest, held] of sizes.kept) {
    if (sizes.bytes <= KEPT_MAX_BYTES) return;
    sizes.kept.delete(oldest);
    sizes.bytes -= held.length;
  }
}

/** The picture in this width as WebP, from the kept sizes or made now; null
 * when the library cannot make it. Named by the PNG's own bytes, so a size
 * can never be another picture's. */
export function makeSmallPicture(png: Buffer, width: number): Promise<Buffer | null> {
  const name = `${createHash("sha256").update(png).digest("base64url")}:${width}`;
  const kept = sizes.kept.get(name);
  if (kept) {
    sizes.kept.delete(name);
    sizes.kept.set(name, kept);
    return Promise.resolve(kept);
  }
  const under = sizes.making.get(name);
  if (under) return under;
  const made = inPlace(async () => {
    const { default: sharp } = await import("sharp");
    // Each size is made once, so what the library would remember is only memory.
    sharp.cache(false);
    const data = await sharp(png, { limitInputPixels: MAX_PIXELS, sequentialRead: true })
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 75, effort: 4 })
      .toBuffer();
    keep(name, data);
    return data;
  }).catch((failure: unknown) => {
    console.error("[pictures] a small size could not be made", failure);
    return null;
  }).finally(() => sizes.making.delete(name));
  sizes.making.set(name, made);
  return made;
}

/** The small size that covers this many pixels, for a request, which never
 * waits long: null past the wait, while the size is still being made for the
 * next one who asks. */
export async function smallPicture(png: Buffer, wanted: number, waitMs: number = WAIT_MS): Promise<Buffer | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  try {
    return await Promise.race([makeSmallPicture(png, keptWidth(Object.values(SMALL_PICTURE_WIDTHS), wanted)), late]);
  } finally {
    clearTimeout(timer);
  }
}
