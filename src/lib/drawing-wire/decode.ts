import type { LayerRenderData } from "@/lib/layer-render";
import { DEPTH, NOTHING, partOfSecond, VALUE, type WireHeader, type WireInts } from "./format";

/**
 * Reads an answer in the compact form (format.ts) back into the answer its
 * JSON would have given, for the layer that was asked.
 */
export function decodeDrawing(buffer: ArrayBuffer, layerId: string): LayerRenderData {
  const bytes = new Uint8Array(buffer), length = new DataView(buffer).getUint32(0, true);
  let at = 4;
  const take = (count: number) => {
    if (at + count > bytes.length) throw new RangeError("The drawing ends before its columns do.");
    return bytes.subarray(at, (at += count));
  };
  const json = (count: number): unknown => JSON.parse(new TextDecoder().decode(take(count)));
  const ints = ({ count, width, from, steps }: WireInts): Int32Array => {
    const planes = take(count * width), out = new Int32Array(count);
    for (let plane = 0; plane < width; plane++) {
      const start = plane * count, shift = plane * 8;
      for (let i = 0; i < count; i++) out[i] |= planes[start + i] << shift;
    }
    if (!steps) for (let i = 0; i < count; i++) out[i] += from;
    else for (let i = 0, before = 0; i < count; i++) out[i] = before = (before + ((out[i] >>> 1) ^ -(out[i] & 1))) | 0;
    return out;
  };

  const { answer, features: count, shapes, columns } = json(length) as WireHeader;
  const type = ints(shapes.type), counts = ints(shapes.counts), x = ints(shapes.x), y = ints(shapes.y), scale = 10 ** shapes.decimals;
  let part = 0, next = 0;
  const point = (): [number, number] => { const i = next++; return [x[i] / scale, y[i] / scale]; };
  const shape = (depth: number): unknown => {
    if (depth === 0) return point();
    const out = new Array<unknown>(counts[part++]);
    for (let i = 0; i < out.length; i++) out[i] = depth === 1 ? point() : shape(depth - 1);
    return out;
  };
  const starts = new Int32Array(count);
  const features = new Array<{ type: "Feature"; geometry: unknown; properties: Record<string, unknown> }>(count);
  for (let i = 0; i < count; i++) {
    starts[i] = next;
    const name = shapes.types[type[i]];
    features[i] = { type: "Feature", geometry: { type: name, coordinates: shape(DEPTH[name]) }, properties: {} };
  }

  for (const column of columns) {
    const held = column.held && ints(column.held), { name } = column, holders: number[] = [];
    for (let i = 0; i < count; i++) {
      if (!held || held[i] === VALUE) holders.push(i);
      else if (held[i] === NOTHING) features[i].properties[name] = null;
    }
    const set = (value: (i: number) => unknown) => { for (let i = 0; i < holders.length; i++) features[holders[i]].properties[name] = value(i); };
    const { values } = column;
    switch (values.as) {
      case "numbers": {
        const numbers = ints(values.ints), over = 10 ** values.decimals;
        set((i) => numbers[i] / over);
        break;
      }
      case "doubles": {
        const planes = take(values.count * 8), raw = new Uint8Array(planes.length), numbers = new Float64Array(raw.buffer);
        for (let i = 0; i < values.count; i++) for (let plane = 0; plane < 8; plane++) raw[i * 8 + plane] = planes[plane * values.count + i];
        set((i) => numbers[i]);
        break;
      }
      case "words": {
        const words = json(values.bytes) as unknown[], places = ints(values.ints);
        set((i) => words[places[i]]);
        break;
      }
      case "list": {
        const list = json(values.bytes) as unknown[];
        set((i) => list[i]);
        break;
      }
      case "days": {
        const days = ints(values.ints);
        set((i) => new Date(days[i] * 86_400_000).toISOString().slice(0, 10));
        break;
      }
      case "seconds": {
        const seconds = ints(values.ints), { between, behind, digits = 0 } = values, parts = values.parts && ints(values.parts);
        set((i) => {
          const text = new Date(seconds[i] * 1000).toISOString();
          return text.slice(0, 10) + between + text.slice(11, 19) + (parts ? partOfSecond(parts[i], digits) : "") + behind;
        });
        break;
      }
      case "points": {
        const right = ints(values.x), up = ints(values.y), over = 10 ** values.decimals, step = over / scale;
        set((i) => { const start = starts[holders[i]]; return [(Math.round(x[start] * step) + right[i]) / over, (Math.round(y[start] * step) + up[i]) / over]; });
      }
    }
  }
  return { layerId, ...answer, geojson: { type: "FeatureCollection", features } };
}
