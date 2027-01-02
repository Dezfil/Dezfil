import { brotliCompressSync, constants } from "node:zlib";
import type { LayerRenderData } from "@/lib/layer-render";
import { COORDINATE_DECIMALS, DEPTH, MISSING, NOTHING, partOfSecond, VALUE, type WireColumn, type WireHeader, type WireInts, type WireValues } from "./format";

/**
 * Writes an inline answer in the compact form (format.ts). Each column is
 * written in every way that holds it exactly and kept in the one that packs
 * smallest, which takes its time: it is for an answer made once and read
 * often. Null where the form cannot hold the answer: a geometry of another
 * kind or with a height, or a coordinate far outside the earth.
 */
export function encodeDrawing(answer: Omit<LayerRenderData, "layerId">): Buffer | null {
  const { geojson, ...around } = answer;
  const features = (geojson as { features: Feature[] }).features;
  const parts: Uint8Array[] = [];
  const shapes = encodeShapes(features, parts);
  if (!shapes) return null;
  const names = new Set<string>();
  for (const { properties } of features) for (const name of Object.keys(properties)) names.add(name);
  if (names.has("__proto__")) return null;
  const columns: WireColumn[] = [];
  for (const name of names) columns.push(encodeColumn(name, features, parts));
  const header: WireHeader = { answer: around, features: features.length, shapes: shapes.shapes, columns };
  const text = Buffer.from(JSON.stringify(header)), length = Buffer.alloc(4);
  length.writeUInt32LE(text.length);
  return Buffer.concat([length, text, ...parts]);
}

interface Feature { geometry: { type: string; coordinates: unknown } | null; properties: Record<string, unknown> }
type Point = [number, number];

const packed = (bytes: Uint8Array) => brotliCompressSync(bytes, {
  params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length },
}).length;

/** The smallest number of decimals, up to `most`, with which every number is
 * a whole one that fits four bytes; null where there is none. */
function decimalsOf(numbers: readonly number[], most: number, same: (whole: number, n: number) => boolean = (whole, n) => whole === n && !Object.is(n, -0)): number | null {
  for (let decimals = 0; decimals <= most; decimals++) {
    const scale = 10 ** decimals;
    if (numbers.every((n) => { const whole = Math.round(n * scale); return fits(whole) && same(whole / scale, n); })) return decimals;
  }
  return null;
}
const fits = (whole: number) => whole >= -(2 ** 31) && whole < 2 ** 31;
/** The decimals of coordinates: those they were written with, where the
 * engine's own arithmetic left a trace of less than a thousandth of a
 * millimetre behind them, else as many as are kept of any. */
const coordinateDecimals = (numbers: readonly number[]) => decimalsOf(numbers, COORDINATE_DECIMALS, (whole, n) => Math.abs(whole - n) < 1e-11) ?? COORDINATE_DECIMALS;

function planes(values: readonly number[], width: number): Uint8Array {
  const count = values.length, out = new Uint8Array(count * width);
  for (let plane = 0; plane < width; plane++) for (let i = 0; i < count; i++) out[plane * count + i] = Math.floor(values[i] / 256 ** plane) & 255;
  return out;
}
const widthFor = (most: number) => (most === 0 ? 0 : most < 2 ** 8 ? 1 : most < 2 ** 16 ? 2 : most < 2 ** 24 ? 3 : 4);

/** Whole numbers of four bytes, as they are or as steps. */
function ints(values: readonly number[]): { ints: WireInts; bytes: Uint8Array } {
  let least = Infinity, most = -Infinity;
  for (const value of values) { if (value < least) least = value; if (value > most) most = value; }
  if (!values.length) return { ints: { count: 0, width: 0, from: 0 }, bytes: new Uint8Array(0) };
  const plain = { ints: { count: values.length, width: widthFor(most - least), from: least }, bytes: planes(values.map((v) => v - least), widthFor(most - least)) };
  if (most === least) return plain;
  let before = 0, widest = 0;
  const steps = values.map((value) => {
    const step = (value - before) | 0, unsigned = ((step << 1) ^ (step >> 31)) >>> 0;
    before = value; widest = Math.max(widest, unsigned);
    return unsigned;
  });
  const stepped = { ints: { count: values.length, width: widthFor(widest), from: 0, steps: true as const }, bytes: planes(steps, widthFor(widest)) };
  return packed(stepped.bytes) < packed(plain.bytes) ? stepped : plain;
}

function encodeShapes(features: readonly Feature[], parts: Uint8Array[]): { shapes: WireHeader["shapes"] } | null {
  const types: string[] = [], type: number[] = [], counts: number[] = [], xs: number[] = [], ys: number[] = [];
  const point = (at: unknown): boolean => {
    const [x, y, ...more] = at as number[];
    if (more.length || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    xs.push(x); ys.push(y);
    return true;
  };
  const walk = (at: unknown, depth: number): boolean => {
    if (depth === 0) return point(at);
    const inner = at as unknown[];
    counts.push(inner.length);
    return inner.every((part) => walk(part, depth - 1));
  };
  for (const { geometry } of features) {
    const depth = geometry ? DEPTH[geometry.type] : undefined;
    if (depth === undefined) return null;
    if (!types.includes(geometry!.type)) types.push(geometry!.type);
    type.push(types.indexOf(geometry!.type));
    if (!walk(geometry!.coordinates, depth)) return null;
  }
  const decimals = Math.max(coordinateDecimals(xs), coordinateDecimals(ys));
  const whole = (numbers: number[]) => numbers.map((n) => Math.round(n * 10 ** decimals) + 0);
  const [x, y] = [whole(xs), whole(ys)];
  if (![...x, ...y].every(fits)) return null;
  const written = [ints(type), ints(counts), ints(x), ints(y)];
  parts.push(...written.map(({ bytes }) => bytes));
  return { shapes: { types, type: written[0].ints, counts: written[1].ints, decimals, x: written[2].ints, y: written[3].ints } };
}

const DAY = /^(\d{4})-(\d\d)-(\d\d)$/;
const SECOND = /^(\d{4}-\d\d-\d\d)(\D)(\d\d:\d\d:\d\d)((?:\.\d{1,6})?)(.*)$/;

/** Moments as whole numbers, where every one is written in one way and comes
 * back as it was. */
function moments(values: readonly unknown[]): { values: WireValues; bytes: Uint8Array[] } | null {
  if (typeof values[0] !== "string") return null;
  const numbers: number[] = [];
  if (DAY.test(values[0])) {
    for (const value of values) {
      const day = typeof value === "string" && DAY.test(value) ? Date.parse(`${value}T00:00:00Z`) / 86_400_000 : NaN;
      if (!Number.isInteger(day) || new Date(day * 86_400_000).toISOString().slice(0, 10) !== value) return null;
      numbers.push(day);
    }
    const written = ints(numbers);
    return { values: { as: "days", ints: written.ints }, bytes: [written.bytes] };
  }
  const read = values.map((value) => (typeof value === "string" ? SECOND.exec(value) : null));
  if (!read[0]) return null;
  // Parts of a second that all have alike are words behind it.
  const alike = read.every((found) => found?.[4] === read[0]![4]), digits = alike ? 0 : read.reduce((most, found) => Math.max(most, (found?.[4].length ?? 1) - 1), 0);
  const between = read[0][2], behind = (alike ? read[0][4] : "") + read[0][5], parts: number[] = [];
  for (const found of read) {
    if (!found || found[2] !== between || (alike ? found[4] : "") + found[5] !== behind) return null;
    const [, date, , time, fraction] = found, second = Date.parse(`${date}T${time}Z`) / 1000;
    if (!Number.isInteger(second) || !fits(second) || new Date(second * 1000).toISOString().slice(0, 19) !== `${date}T${time}`) return null;
    numbers.push(second);
    if (alike) continue;
    const part = Number(fraction.slice(1).padEnd(digits, "0"));
    if (partOfSecond(part, digits) !== fraction) return null;
    parts.push(part);
  }
  const written = ints(numbers), further = alike ? null : ints(parts);
  return { values: { as: "seconds", between, behind, ints: written.ints, ...(further ? { digits, parts: further.ints } : {}) },
    bytes: [written.bytes, ...(further ? [further.bytes] : [])] };
}

/** Points, each as the way from its feature's first coordinate. */
function points(values: readonly unknown[], starts: readonly (Point | null)[]): { values: WireValues; bytes: Uint8Array[] } | null {
  if (!values.every((value) => Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === "number")) || !starts.every((start) => start)) return null;
  const decimals = coordinateDecimals([...(values as Point[]), ...(starts as Point[])].flat()), scale = 10 ** decimals, xs: number[] = [], ys: number[] = [];
  for (const [i, value] of (values as Point[]).entries()) {
    const [x, y] = value.map((n, axis) => Math.round(n * scale) - Math.round(starts[i]![axis] * scale));
    if (!fits(x) || !fits(y)) return null;
    xs.push(x); ys.push(y);
  }
  const [x, y] = [ints(xs), ints(ys)];
  return { values: { as: "points", decimals, x: x.ints, y: y.ints }, bytes: [x.bytes, y.bytes] };
}

function numbers(values: readonly unknown[]): { values: WireValues; bytes: Uint8Array[] } | null {
  if (!values.length || !values.every((value) => typeof value === "number")) return null;
  const all = values as number[], decimals = decimalsOf(all, 9);
  if (decimals !== null) {
    const written = ints(all.map((n) => Math.round(n * 10 ** decimals)));
    return { values: { as: "numbers", decimals, ints: written.ints }, bytes: [written.bytes] };
  }
  const raw = new Uint8Array(Float64Array.from(all).buffer), out = new Uint8Array(raw.length);
  for (let i = 0; i < all.length; i++) for (let plane = 0; plane < 8; plane++) out[plane * all.length + i] = raw[i * 8 + plane];
  return { values: { as: "doubles", count: all.length }, bytes: [out] };
}

function texts(values: readonly unknown[]): { values: WireValues; bytes: Uint8Array[] } {
  const list = Buffer.from(JSON.stringify(values));
  const places = new Map<string, number>(), place = values.map((value) => {
    const text = JSON.stringify(value);
    if (!places.has(text)) places.set(text, places.size);
    return places.get(text)!;
  });
  const words = Buffer.from(`[${[...places.keys()].join(",")}]`), written = ints(place);
  return places.size < values.length && packed(words) + packed(written.bytes) < packed(list)
    ? { values: { as: "words", bytes: words.length, ints: written.ints }, bytes: [words, written.bytes] }
    : { values: { as: "list", bytes: list.length }, bytes: [list] };
}

/** The name the server gives a shape's label anchor, a point inside it. */
const ANCHOR = "__anchor";

function firstPoint(at: unknown): Point | null {
  while (Array.isArray(at) && Array.isArray(at[0])) at = at[0];
  return Array.isArray(at) && typeof at[0] === "number" ? (at as Point) : null;
}

function encodeColumn(name: string, features: readonly Feature[], parts: Uint8Array[]): WireColumn {
  const held: number[] = [], values: unknown[] = [], holders: Feature[] = [];
  for (const feature of features) {
    const value = feature.properties[name];
    held.push(!Object.hasOwn(feature.properties, name) ? MISSING : value === null ? NOTHING : VALUE);
    if (held.at(-1) === VALUE) { values.push(value); holders.push(feature); }
  }
  const which = held.every((state) => state === VALUE) ? null : ints(held);
  if (which) parts.push(which.bytes);
  const written = (name === ANCHOR ? points(values, holders.map(({ geometry }) => firstPoint(geometry!.coordinates))) : null)
    ?? numbers(values) ?? moments(values) ?? texts(values);
  parts.push(...written.bytes);
  return { name, ...(which ? { held: which.ints } : {}), values: written.values };
}
