import { Layer, type UpdateParameters } from "@deck.gl/core";
import { MVTLayer } from "@deck.gl/geo-layers";
import { passesSoon, pause, retryAfterMs, waitAfter, whenShown } from "../server-wait";

/** The connection broke before all of a tile was there. */
export class ConnectionLost extends Error {
  constructor(cause: unknown) { super("The connection was lost before the tile was there.", { cause }); }
}
/** A tile that was asked for long enough. */
class GivenUp extends Error {
  constructor(cause: unknown) { super("The tile did not come. The next move of the map asks for it again.", { cause }); }
}

/** A failure to load a tile says by its answer whether to come back. One
 * without an answer comes back if the connection was lost. */
function comesBack(cause: unknown): { asked: number } | null {
  if (cause instanceof ConnectionLost) return { asked: 0 };
  const answer = (cause as { response?: unknown } | null)?.response;
  return answer instanceof Response && passesSoon(answer) ? { asked: retryAfterMs(answer.headers) } : null;
}

/** How long a tile is asked for before it gives its place to others. */
const GIVEN_UP_AFTER_MS = 10 * 60_000;

/**
 * Loads a tile until the server has answered it. The waits grow to a
 * minute, and a tile keeps its place among the few that load at the same
 * time, so a busy server is asked less and less. A tile that left the view
 * is given up, and so is one that has not come for ten minutes. While
 * nobody looks at the page nothing is asked for again; once somebody does,
 * the tile begins anew.
 */
export async function loadPatiently<T>(load: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let began = Date.now();
  for (let waits = 1; ; waits++) {
    try { return await load(); }
    catch (cause) {
      const later = signal?.aborted ? null : comesBack(cause);
      if (!later) throw cause;
      const wait = waitAfter(waits, later.asked), left = began + GIVEN_UP_AFTER_MS - Date.now();
      await pause(Math.min(wait, left), signal);
      if (await whenShown(signal)) { began = Date.now(); waits = 0; }
      else if (wait >= left && !signal?.aborted) throw new GivenUp(cause);
      if (signal?.aborted) throw cause;
    }
  }
}

/** The browser says TypeError for a lost connection, as any code does for a
 * mistake of its own, so only what breaks on the way is given a name. */
function onTheWay(cause: unknown): never {
  throw cause instanceof TypeError ? new ConnectionLost(cause) : cause;
}
/** Reads a tile whole before it is parsed. */
async function readTile(url: string, signal?: AbortSignal): Promise<Response> {
  const answer = await fetch(url, { signal }).catch(onTheWay);
  if (!answer.ok) return answer;
  return new Response(await answer.arrayBuffer().catch(onTheWay), { headers: answer.headers });
}

type Loads = MVTLayer["props"]["fetch"];
type Tile = Parameters<MVTLayer["_onTileError"]>[1];
interface Told { onWhole?: (() => void) | null; onFailed?: (() => void) | null; answer?: unknown }
const loadByItself = (Layer.defaultProps as unknown as { fetch: { value: Loads } }).fetch.value;
const load: Loads = (url, context) => loadByItself(url, {
  ...context,
  loadOptions: { ...context.loadOptions, fetch: (address: string) => readTile(address, context.signal) },
});

/** A vector tile layer that loads its tiles so. It says through `onTiles`
 * when other tiles are on the map than before, and waits for no slow one
 * among them, and once all in view are done, through `onWhole` that every one
 * is there, or through `onFailed` that one has failed for good. Those are
 * asked for again when `answer`, which named the tiles, is another one. */
export class PatientMVTLayer extends MVTLayer {
  static layerName = "PatientMVTLayer";
  static defaultProps = {
    fetch: { type: "function", value: load },
    onTiles: { type: "function", value: null, optional: true },
    onWhole: { type: "function", value: null, optional: true },
    onFailed: { type: "function", value: null, optional: true },
    answer: { type: "object", value: null, optional: true },
  } as unknown as typeof MVTLayer.defaultProps;
  declare state: MVTLayer["state"] & { givenUp?: Tile[]; failed?: WeakSet<Tile> };

  getTileData(tile: Parameters<MVTLayer["getTileData"]>[0]) {
    return loadPatiently(() => super.getTileData(tile), tile.signal);
  }
  _onTileError(error: unknown, tile: Tile) {
    super._onTileError(error, tile);
    (this.state.failed ??= new WeakSet()).add(tile);
    if (error instanceof GivenUp) (this.state.givenUp ??= []).push(tile);
  }
  _onTileLoad(tile: Tile) {
    super._onTileLoad(tile);
    this.state.failed?.delete(tile);
  }
  /** Deck is done with a view also where a tile of it has failed. */
  _onViewportLoad() {
    super._onViewportLoad();
    const { tileset, failed } = this.state, { onWhole, onFailed } = this.props as Told;
    if (tileset!.selectedTiles!.some((tile) => failed?.has(tile))) onFailed?.(); else onWhole?.();
  }
  updateState(params: UpdateParameters<this>) {
    const { tileset, givenUp, failed } = this.state;
    const anew = tileset && (params.props as Told).answer !== (params.oldProps as Told).answer;
    if (anew || params.changeFlags.viewportChanged) {
      const moved = givenUp?.splice(0) ?? [];
      for (const tile of anew ? tileset.tiles.filter((one) => failed?.has(one)) : moved) tile.setNeedsReload();
    }
    const before = this.state.frameNumber;
    super.updateState(params);
    // Deck counts a change of the tiles it shows, and shows one as soon as it
    // is there. It updates a layer once for each picture of the map at the most.
    if (this.state.frameNumber !== before) (this.props as { onTiles?: (() => void) | null }).onTiles?.();
  }
}
