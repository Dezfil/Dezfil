import type { Layer as DeckLayer, PickingInfo } from "@deck.gl/core";
import type { MapLibreOverlay } from "@deck.gl/maplibre";
import type { RenderedLayer } from "./MapCanvas";
import type { TilePart } from "./tile-parts";

/**
 * The place an open pop-up describes: which feature it is, told again among
 * new data, and whether the pointer is on it. Pure, so the rules are held on
 * plain features without a map.
 */

/** A geometry as the layer's answer holds it. */
export interface Shape {
  type: string;
  coordinates?: unknown;
  geometries?: Shape[];
}

type Fields = Record<string, unknown>;
interface Row {
  geometry?: Shape | null;
  properties?: Fields | null;
}

export interface ClickedPlace {
  /** The layer it belongs to, and the kind of drawing that was clicked. */
  owner: string;
  drawnAs: string;
  /** What it was read from: the layer's features, or its tiles' address. */
  source: unknown;
  /** Its row there; in a layer of tiles, its row in the clicked tile. */
  index: number;
  properties: Fields;
  /** Its whole geometry; null in a layer of tiles, which holds it in parts. */
  shape: Shape | null;
  tile?: PlaceInTiles;
}

/** A place of a layer drawn from tiles. */
export interface PlaceInTiles {
  /** Its running number, the same in every tile it lies in. Tiles made
   * before places had one say null: there the clicked part is all there is. */
  number: string | number | null;
  clicked: TilePart;
}

/** What is read of one of deck's tiles. */
export interface DrawnTile {
  index: { x: number; y: number; z: number };
  content?: unknown;
}

/** Whether a place was read from a layer's tiles, whose address its source is. */
export const readFromTiles = (place: Pick<ClickedPlace, "source">): boolean => typeof place.source === "string";

type TiledPick = PickingInfo & { tile?: DrawnTile };
type SourceLayer = Pick<RenderedLayer, "id" | "visible" | "viz" | "geojson" | "tiles" | "popup">;
type DrawnLayer = Pick<DeckLayer, "id"> & { state?: { tileset?: { tiles?: (DrawnTile & { isVisible?: boolean })[] } } | null };

const drawnAs = (layer: Pick<RenderedLayer, "viz">): string => layer.viz?.type ?? "points";
const sourceOf = (layer: Pick<SourceLayer, "tiles" | "geojson">): unknown => layer.tiles?.url ?? layer.geojson;

/** Whether the layer draws what the place was read from. While a slider draws
 * estimates it does not: the place may look otherwise there, or be missing. */
export const showsPlace = (layer: Pick<SourceLayer, "tiles" | "geojson">, place: Pick<ClickedPlace, "source">): boolean =>
  sourceOf(layer) === place.source;

function rowsOf(layer: SourceLayer): Row[] {
  const features = (layer.geojson as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) ? (features as Row[]) : [];
}

/** The tiles of a layer that are on the map, read from the deck layer that
 * draws it now: a filter that moves on the graphics card draws it with
 * another one, and the one before has let go of its tiles. */
export function tilesOnMap(overlay: MapLibreOverlay | null, layerId: string): readonly DrawnTile[] {
  const layers = (overlay as unknown as { _deck?: { layerManager?: { getLayers(): DrawnLayer[] } | null } } | null)?._deck?.layerManager?.getLayers() ?? [];
  const tileset = layers.find(({ id, state }) => id.startsWith(`${layerId}:mvt`) && state?.tileset)?.state?.tileset;
  return (tileset?.tiles ?? []).filter((tile) => tile.isVisible && tile.content);
}

/** The place a click hit. Icons, arcs and the single points between clusters
 * are drawn from rows of their own, which share their fields' object with the
 * feature they were read from. */
export function placeOf(info: PickingInfo, layer: SourceLayer): ClickedPlace {
  const picked = info.object as { id?: string | number; properties?: Fields | null };
  const properties = picked.properties ?? {};
  const place = { owner: layer.id, drawnAs: drawnAs(layer), source: sourceOf(layer), properties };
  if (layer.tiles?.url) {
    const tile = (info as TiledPick).tile;
    const row = Array.isArray(tile?.content) ? (tile.content as Row[])[info.index] : undefined;
    return {
      ...place, index: info.index, shape: null,
      ...(tile && row?.geometry
        ? { tile: { number: picked.id ?? null, clicked: { ...tile.index, shape: row.geometry } } }
        : null),
    };
  }
  const rows = rowsOf(layer);
  const own = (row: Row | undefined) => row !== undefined && (row === picked || (row.properties != null && row.properties === picked.properties));
  const index = own(rows[info.index]) ? info.index : rows.findIndex(own);
  return { ...place, index, shape: rows[index]?.geometry ?? null };
}

/** Whether the pointer is on the place. */
export function isPlace(info: PickingInfo, owner: { id: string } | undefined, place: ClickedPlace): boolean {
  const picked = info.object as { id?: string | number; properties?: Fields | null } | undefined;
  if (!picked || owner?.id !== place.owner) return false;
  if (!place.tile) return picked.properties === place.properties;
  if (place.tile.number !== null) return picked.id === place.tile.number;
  const at = (info as TiledPick).tile?.index;
  const { x, y, z } = place.tile.clicked;
  return info.index === place.index && at?.x === x && at.y === y && at.z === z;
}

/** About a tenth of a millimetre on the ground: the same spot, spelled by
 * another query. */
const SAME_SPOT = 1e-9;

function sameCoordinates(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= SAME_SPOT;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((value, i) => sameCoordinates(value, b[i]));
}

function sameShape(a: Shape | null | undefined, b: Shape | null | undefined): boolean {
  if (!a || !b || a.type !== b.type) return false;
  if (a.geometries || b.geometries) {
    return a.geometries?.length === b.geometries?.length && !!a.geometries?.every((part, i) => sameShape(part, b.geometries![i]));
  }
  return sameCoordinates(a.coordinates, b.coordinates);
}

/** How many of the fields it had a feature has unchanged. */
function sameValues(row: Row, before: Fields): number {
  return Object.keys(before).filter((field) => {
    const now = row.properties?.[field];
    return Object.is(now, before[field]) || (typeof now === "object" && JSON.stringify(now) === JSON.stringify(before[field]));
  }).length;
}

/**
 * The place after a change of the layers: the same one while its layer still
 * draws from the same data, itself again among new data, or null once it is
 * gone. It is told by its geometry: the same shape at the same spot. Where
 * several lie on one spot it is the one with its identity, if it has one of
 * its own, else the one with its values.
 */
export function followPlace(place: ClickedPlace, layer: SourceLayer | undefined): ClickedPlace | null {
  if (!layer?.visible || drawnAs(layer) !== place.drawnAs) return null;
  const source = sourceOf(layer);
  // Between two answers a layer has nothing to read, and while a slider is
  // dragged it draws estimates, which no card shows.
  if (!source || showsPlace(layer, place) || layer.popup?.length === 0) return place;
  if (layer.tiles?.url || readFromTiles(place)) return null;
  const identity = place.properties.feature_id;
  const rows = rowsOf(layer);
  let index = -1;
  let most = -1;
  rows.forEach((row, i) => {
    if (!sameShape(row?.geometry, place.shape)) return;
    const itself = typeof identity === "string" && row.properties?.feature_id === identity;
    const values = itself ? Infinity : sameValues(row, place.properties);
    if (values > most || (values === most && i === place.index)) [index, most] = [i, values];
  });
  if (index === -1) return null;
  return { ...place, source, index, properties: rows[index].properties ?? {}, shape: rows[index].geometry ?? null };
}
