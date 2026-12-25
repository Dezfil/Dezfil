import type * as maplibregl from "maplibre-gl";
import { readAgain } from "../read-again";
import { isLater, waitAfter } from "../server-wait";

type Tile = { x: number; y: number; z: number };
/** What the map's events carry about a tile. */
type TileEvent = { sourceId?: string; error?: unknown; tile?: { tileID?: { canonical?: Tile } } };

const sameServer = (address: string, origin: string): boolean => {
  try { return new URL(address, origin).origin === origin; } catch { return false; }
};
/** Whether a request failed because the server was busy, starting or gone. */
const passing = (error: unknown): boolean => {
  const status = (error as { status?: number } | undefined)?.status;
  return status === undefined ? error instanceof TypeError : isLater(status);
};

/** Whether a basemap style this server had no time for can be read after
 * all. Never for another server's, nor for one that was answered. */
export async function styleComesBack(url: string, error: unknown, origin = window.location.origin): Promise<boolean> {
  if (!passing(error) || !sameServer(url, origin)) return false;
  return readAgain(url).then((answer) => answer.ok, () => false);
}

/** This many tiles ask first, for all that are missing. */
const FIRST_TO_ASK = 4;

/**
 * Asks again for the basemap tiles this server had no time for: the map
 * itself leaves such a tile empty until the page is opened anew. After a
 * wait, longer each time, a few tiles ask first, and once one of them is
 * there the others follow. Tiles of other servers are left to the map.
 */
export function attachPatientImagery(map: maplibregl.Map, origin = window.location.origin): void {
  const missing = new Map<string, { source: string; tile: Tile }>();
  let asked = new Set<string>(), waits = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const own = (source: string): boolean => {
    const tiles = (map.getSource(source) as { tiles?: string[] } | undefined)?.tiles;
    return !!tiles?.length && sameServer(tiles[0], origin);
  };
  const named = (event: TileEvent) => {
    const tile = event.tile?.tileID?.canonical, source = event.sourceId;
    return tile && source ? { key: `${source}/${tile.z}/${tile.x}/${tile.y}`, source, tile: { x: tile.x, y: tile.y, z: tile.z } } : null;
  };
  const ask = (count: number) => {
    // The newest first: after a move of the map the older ones are out of view.
    const next = [...missing].slice(-count);
    asked = new Set(next.map(([key]) => key));
    const bySource = new Map<string, Tile[]>();
    for (const [key, { source, tile }] of next) {
      missing.delete(key);
      bySource.set(source, [...(bySource.get(source) ?? []), tile]);
    }
    // A tile no longer in view is loaded anew when it comes back into it.
    for (const [source, tiles] of bySource) if (map.getSource(source)) map.refreshTiles(source, tiles);
    wait();
  };
  const wait = () => {
    if (timer === null && missing.size > 0) timer = setTimeout(() => { timer = null; ask(FIRST_TO_ASK); }, waitAfter(++waits));
  };

  map.on("error", (event) => {
    const failed = named(event as TileEvent);
    if (!failed || !passing((event as TileEvent).error) || !own(failed.source)) return;
    missing.delete(failed.key);
    missing.set(failed.key, failed);
    wait();
  });
  map.on("sourcedata", (event) => {
    const loaded = named(event as TileEvent);
    if (!loaded || !asked.has(loaded.key)) return;
    asked = new Set();
    waits = 0;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (missing.size > 0) ask(missing.size);
  });
  // Another style brings its own tiles.
  map.on("styledata", () => { for (const [key, { source }] of missing) if (!map.getSource(source)) missing.delete(key); });
  map.on("remove", () => { if (timer !== null) clearTimeout(timer); missing.clear(); });
}
