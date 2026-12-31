import type * as maplibregl from "maplibre-gl";

/** How much of the satellite images in view is not there; null for nothing. */
export type MissingImagery = "some" | "all" | null;

type Spot = { x: number; y: number; z: number };
/** What the map's events carry about a tile. */
type TileEvent = { sourceId?: string; tile?: { state?: string; tileID?: { canonical?: Spot } } };
type Imagery = { tiles?: string[]; tileSize: number; minzoom?: number; maxzoom?: number };

/** Where this server hands out its satellite images, signed in and published. */
const IMAGES = "/basemaps/satellite/tiles/";
/** Images that come within this time were slow, not missing. */
const TELL_AFTER_MS = 2_000;

const keyOf = ({ x, y, z }: Spot) => `${z}/${x}/${y}`;

/**
 * Says when satellite images cannot be loaded, and when they are there after
 * all: the map itself leaves such a place black and tells nobody. Only what
 * is in view counts. A tile that is asked for again stays missing until it
 * has come.
 */
export function attachMissingImagery(map: maplibregl.Map, tell: (missing: MissingImagery) => void): void {
  const missing = new Set<string>();
  let source: string | null = null;
  let told: MissingImagery = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const imagery = (id: string | null): Imagery | null => {
    const held = id === null ? undefined : (map.getSource(id) as unknown as Imagery | undefined);
    return held?.tiles?.[0]?.includes(IMAGES) ? held : null;
  };
  const now = (): MissingImagery => {
    const held = imagery(source);
    // Another basemap: whatever this one lacked is nobody's loss.
    if (!held) missing.clear();
    if (!held || missing.size === 0) return null;
    // As the map counts the tiles of a picture.
    const wanted = map.coveringTiles({ tileSize: held.tileSize, minzoom: held.minzoom, maxzoom: held.maxzoom, roundZoom: true });
    const gone = wanted.filter((tile) => missing.has(keyOf(tile.canonical))).length;
    return gone === 0 ? null : gone === wanted.length ? "all" : "some";
  };
  const say = (is: MissingImagery) => {
    if (is === told) return;
    told = is;
    tell(is);
  };
  const stop = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  const look = () => {
    const is = now();
    if (is === null) stop();
    if (is === null || told !== null) say(is);
    else timer ??= setTimeout(() => { timer = null; say(now()); }, TELL_AFTER_MS);
  };

  const heard = (event: unknown, failed: boolean) => {
    const { sourceId, tile } = event as TileEvent;
    const spot = tile?.tileID?.canonical;
    if (!spot || !sourceId || !imagery(sourceId)) return;
    source = sourceId;
    if (failed || tile.state === "errored") missing.add(keyOf(spot));
    else if (!missing.delete(keyOf(spot))) return;
    look();
  };
  map.on("error", (event) => heard(event, true));
  map.on("sourcedata", (event) => heard(event, false));
  map.on("moveend", look);
  map.on("styledata", look);
  map.on("remove", () => { stop(); missing.clear(); say(null); });
}
