import type { MapWithLayers } from "@/lib/metadata/maps";
import { typedParts, type TypedPart } from "../../ui/typed-parts";
import { same } from "./layer-fields";
import type { MapChange } from "./map-changes";

/**
 * The fields of a map that save when they are left, on a map that somebody
 * else changes meanwhile. A field names its part by where the map stores it
 * (`layerPart`), so one reading answers for all of them: whether the page may
 * go on with a newer version under what is typed, and what is lost where it
 * may not.
 */
type Values = Record<string, unknown>;
const placeOf = (part: string): { layerId: string | null; path: string[] } => {
  const cut = part.indexOf("/");
  return { layerId: cut < 0 ? null : part.slice(0, cut), path: part.slice(cut + 1).split(".") };
};
const holder = (map: MapWithLayers, layerId: string | null) =>
  (layerId === null ? map : map.layers.find((layer) => layer.id === layerId)) as Values | undefined;

/** What the map stores for a part; undefined where it has none of it. */
function storedAt(map: MapWithLayers, part: string): unknown {
  const { layerId, path } = placeOf(part);
  return path.reduce<unknown>((value, key) => (value && typeof value === "object" ? (value as Values)[key] : undefined), holder(map, layerId));
}

/** Whether the map as it was read again holds another value for a part in
 * whose field something is typed: what stands there would be written over it. */
export function typedOver(known: MapWithLayers, read: MapWithLayers): boolean {
  return typedParts().some(({ part }) => part !== null && !same(storedAt(known, part), storedAt(read, part)));
}

/** The settings whose field holds the stored text itself. */
const TEXTS = new Set(["name", "legendTitle", "legendLabels", "legendAttrs"]);

const put = (value: unknown, [key, ...rest]: string[], text: string | null): unknown => {
  if (key === undefined) return text;
  const next: Values | unknown[] = /^\d+$/.test(key) ? Array.from((value as unknown[] | null) ?? []) : { ...(value as Values | null) };
  (next as Values)[key] = put((next as Values)[key], rest, text);
  return Array.isArray(next) ? Array.from(next, (each) => each ?? null) : next;
};

/** The map as its page shows it, with what is typed in it, for the list of
 * what is not saved. What is typed as a number or a date is a setting only
 * once its field is left: until then it is told as it was typed. */
export function withTypedParts(held: MapWithLayers, typed: readonly TypedPart[]): { held: MapWithLayers; rows: MapChange[] } {
  const rows: MapChange[] = [];
  let map = held;
  for (const { part, label, text: raw } of typed) {
    if (part === null) continue;
    const text = raw.trim();
    const { layerId, path } = placeOf(part), of = map.layers.find((layer) => layer.id === layerId);
    if (layerId !== null && !of) continue;
    if (!TEXTS.has(path[0])) {
      rows.push({ id: `typed:${part}`, tab: "layers", layerId: of?.id, name: of ? `${of.name}: ${label}` : label, called: of?.name ?? label, facts: [`Typed “${text}”.`], copy: text });
      continue;
    }
    // A name left empty is no new name.
    if (path[0] === "name" && !text) continue;
    const written = <T extends object>(at: T): T => ({ ...at, [path[0]]: put((at as Values)[path[0]], path.slice(1), text || null) });
    map = of ? { ...map, layers: map.layers.map((layer) => (layer === of ? written(layer) : layer)) } : written(map);
  }
  return { held: map, rows };
}
