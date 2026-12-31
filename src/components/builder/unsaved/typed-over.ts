import type { MapWithLayers } from "@/lib/metadata/maps";
import { legendLabelsOf, withShownLabels } from "@/lib/style/legend-keys";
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
const LABELS = "legendLabels";
const placeOf = (part: string): { layerId: string | null; path: string[] } => {
  const cut = part.indexOf("/"), [setting, ...rest] = part.slice(cut + 1).split(".");
  // The key of a legend's line names a column or a value, which can hold a point.
  return { layerId: cut < 0 ? null : part.slice(0, cut), path: setting === LABELS ? [setting, rest.join(".")] : [setting, ...rest] };
};
/** The labels are read by their lines, whichever form the layer carries. */
const holder = (map: MapWithLayers, layerId: string | null): Values | undefined => {
  if (layerId === null) return { ...map };
  const layer = map.layers.find(({ id }) => id === layerId);
  return layer && { ...layer, [LABELS]: legendLabelsOf(layer) };
};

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
const TEXTS = new Set(["name", "legendTitle", LABELS, "legendAttrs"]);

const put = (value: unknown, [key, ...rest]: string[], text: string | null): unknown =>
  key === undefined ? text : { ...(value as Values | null), [key]: put((value as Values | null)?.[key], rest, text) };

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
      // The two ends of a range are one part of the map, in two fields.
      rows.push({ id: `typed:${part}:${label}`, tab: "layers", layerId: of?.id, name: of ? `${of.name}: ${label}` : label, called: of?.name ?? label, facts: [`Typed “${text}”.`], copy: text });
      continue;
    }
    // A name left empty is no new name.
    if (path[0] === "name" && !text) continue;
    const written = <T extends object>(at: T): T => (path[0] === LABELS && of
      ? { ...at, legendLabelsByKey: withShownLabels(legendLabelsOf(of), new Map([[path[1], text || null]])) }
      : { ...at, [path[0]]: put((at as Values)[path[0]], path.slice(1), text || null) });
    map = of ? { ...map, layers: map.layers.map((layer) => (layer === of ? written(layer) : layer)) } : written(map);
  }
  return { held: map, rows };
}
