import { createServer, type RequestListener } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { connect, type AddressInfo } from "node:net";
import { encodePng } from "../src/lib/export/png-codec";

export const PICTURE_GROUND = [245, 240, 230] as const;
export const PICTURE_LAND = [100, 40, 150] as const;
/** One request the ground answered, or is answering: who asked, when it
 * arrived, when its answer was sent, and when its connection closed
 * unanswered. */
export interface GroundRequest { path: string; agent: string; started: number; answered?: number; closed?: number }

/** The ground each of the three built-in style names draws here, so a
 * picture or a page says by its colour which of them it is on. */
export const BUILT_IN_GROUNDS = { dark: [26, 42, 58], positron: [240, 230, 200], liberty: [200, 224, 240] } as const;
export type BuiltInName = keyof typeof BUILT_IN_GROUNDS;
/** The credit the built-in styles' tile description carries: words of its
 * own, so a page that shows them read them from this host. */
export const STUB_CREDIT = "Tiles by the stub host";

export interface PictureBasemapOptions {
  /** Built-in names this host lacks: it answers them "not found". */
  missing?: readonly BuiltInName[];
  /** Grounds of this host's own, for a proof that tells two hosts apart. */
  grounds?: Partial<Record<BuiltInName, readonly number[]>>;
  /** How long a built-in style waits for its answer, in milliseconds. */
  delay?: number;
  /** Serve over https with this key and certificate. */
  tls?: { key: string; cert: string };
  /** The origin the documents name instead of the listener's own, for a
   * host that stands in for another name. */
  origin?: string;
}

const rgb = (colour: readonly number[]) => `rgb(${colour.join(",")})`;

/** What a host of the built-in styles answers at `path`, or null for a path
 * it does not have: the three styles at their three names, each naming its
 * own tiles, fonts and icons on this host, and what they name. */
function builtInAnswer(path: string, origin: string, { missing = [], grounds }: PictureBasemapOptions, pixel: Uint8Array): { type: string; body: string | Uint8Array } | null {
  const json = (value: unknown) => ({ type: "application/json", body: JSON.stringify(value) });
  const style = /^\/styles\/([a-z]+)$/.exec(path)?.[1] as BuiltInName | undefined;
  if (style && style in BUILT_IN_GROUNDS && !missing.includes(style)) return json({
    version: 8, name: style, sprite: `${origin}/sprites/${style}/sprite`, glyphs: `${origin}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      openmaptiles: { type: "vector", url: `${origin}/planet/${style}` },
      place: { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [0, 0] } } },
    },
    layers: [
      { id: "ground", type: "background", paint: { "background-color": rgb(grounds?.[style] ?? BUILT_IN_GROUNDS[style]) } },
      { id: "water", type: "fill", source: "openmaptiles", "source-layer": "water", paint: { "fill-color": rgb(PICTURE_LAND) } },
      { id: "place", type: "symbol", source: "place", layout: { "text-field": "Null Island", "text-font": ["Stub Sans"] } },
    ],
  });
  const tiles = /^\/planet\/([a-z]+)$/.exec(path)?.[1];
  if (tiles) return json({ tilejson: "3.0.0", attribution: STUB_CREDIT, minzoom: 0, maxzoom: 14, tiles: [`${origin}/planet/${tiles}/{z}/{x}/{y}.pbf`] });
  // An empty vector tile, and a glyph range that holds no glyph.
  if (/^\/planet\/[a-z]+\/\d+\/\d+\/\d+\.pbf$/.test(path) || /^\/fonts\/[^/]+\/\d+-\d+\.pbf$/.test(path)) return { type: "application/x-protobuf", body: new Uint8Array() };
  if (/^\/sprites\/[a-z]+\/sprite(@2x)?\.json$/.test(path)) return json({});
  if (/^\/sprites\/[a-z]+\/sprite(@2x)?\.png$/.test(path)) return { type: "image/png", body: pixel };
  return null;
}

/** Real style and tile responses. Run beside the isolated renderer with
 * DEZFIL_EGRESS_ALLOWLIST=127.0.0.1; no browser interception is involved.
 * `/box.json?w=&s=&e=&n=` draws the ground with one land box at those
 * coordinates, so a picture's camera can be read back from its pixels.
 * `/hold.json?ms=&w=&s=&e=&n=` draws the ground with land tiles inside that
 * box only, each answered `ms` milliseconds after it is asked for, or never
 * when `ms` is "never"; every request is recorded with its times.
 * `/styles/dark`, `/styles/positron` and `/styles/liberty` are the three
 * built-in styles as an operator's own host serves them. */
export async function pictureBasemap(options: PictureBasemapOptions = {}) {
  let origin = "", styles = 0, tiles = 0, held = 0, closed = 0;
  const requests: GroundRequest[] = [];
  const tile = encodePng({ width: 1, height: 1, rgba: new Uint8Array([...PICTURE_LAND, 255]) });
  const answer: RequestListener = (request, response) => {
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("cache-control", "no-store");
    const record: GroundRequest = { path: request.url ?? "/", agent: request.headers["user-agent"] ?? "", started: Date.now() };
    requests.push(record);
    response.on("finish", () => { record.answered = Date.now(); });
    response.on("close", () => { if (record.answered === undefined) record.closed = Date.now(); });
    if (request.url?.startsWith("/hold/")) {
      const wait = request.url.split("/")[2];
      if (wait === "never") return;
      const timer = setTimeout(() => { response.setHeader("content-type", "image/png"); response.end(tile); }, Number(wait));
      response.on("close", () => clearTimeout(timer));
      return;
    }
    if (request.url?.startsWith("/hold.json")) {
      styles++;
      const address = new URL(request.url, "http://fixture");
      const [w, s, e, n] = ["w", "s", "e", "n"].map(key => Number(address.searchParams.get(key)));
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ version: 8,
        sources: { held: { type: "raster", tileSize: 512, bounds: [w, s, e, n], tiles: [`${origin}/hold/${address.searchParams.get("ms")}/{z}/{x}/{y}.png`] } },
        layers: [
          { id: "ground", type: "background", paint: { "background-color": `rgb(${PICTURE_GROUND.join(",")})` } },
          { id: "held", type: "raster", source: "held", paint: { "raster-fade-duration": 0 } },
        ],
      }));
      return;
    }
    if (request.url?.startsWith("/stall/")) {
      held++;
      response.on("close", () => { closed++; });
      return; // Accept the request but send neither headers nor bytes.
    }
    const address = new URL(request.url ?? "/", "http://fixture");
    const builtIn = builtInAnswer(address.pathname, origin, options, tile);
    if (builtIn) {
      const style = address.pathname.startsWith("/styles/");
      if (style) styles++;
      response.setHeader("content-type", builtIn.type);
      if (style && options.delay) setTimeout(() => { response.end(builtIn.body); }, options.delay);
      else response.end(builtIn.body);
    } else if (address.pathname === "/box.json") {
      styles++;
      const [w, s, e, n] = ["w", "s", "e", "n"].map(key => Number(address.searchParams.get(key)));
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ version: 8,
        sources: { box: { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] } } } },
        layers: [
          { id: "ground", type: "background", paint: { "background-color": `rgb(${PICTURE_GROUND.join(",")})` } },
          { id: "box", type: "fill", source: "box", paint: { "fill-color": `rgb(${PICTURE_LAND.join(",")})`, "fill-antialias": false } },
        ],
      }));
    } else if (request.url?.endsWith(".json")) {
      styles++;
      const land = request.url === "/land.json" || request.url === "/stall.json";
      const tileUrl = request.url === "/stall.json" ? `${origin}/stall/{z}/{x}/{y}.png` : `${origin}/tile.png`;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ version: 8,
        sources: land ? { land: { type: "raster", tileSize: 512, tiles: [tileUrl] } } : {},
        layers: [
          { id: "ground", type: "background", paint: { "background-color": `rgb(${PICTURE_GROUND.join(",")})` } },
          ...(land ? [{ id: "land", type: "raster", source: "land", paint: { "raster-fade-duration": 0 } }] : []),
        ],
      }));
    } else if (request.url === "/tile.png") {
      tiles++;
      response.setHeader("content-type", "image/png"); response.end(tile);
    } else { response.writeHead(404); response.end(); }
  };
  const server = options.tls ? createSecureServer(options.tls, answer) : createServer(answer);
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address() as AddressInfo;
  origin = options.origin ?? `${options.tls ? "https" : "http"}://127.0.0.1:${port}`;
  return { origin, port, traffic: () => ({ styles, tiles, held, closed }), requests: () => requests.map(r => ({ ...r })), close: async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}

/** Allocate and close a listener, then prove the selected address refuses
 * connections. Check again after rendering to catch accidental port reuse. */
export async function closedPictureAddress() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  const assertClosed = () => new Promise<void>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    socket.setTimeout(1000, () => { socket.destroy(); reject(new Error("Closed-port probe timed out")); });
    socket.once("connect", () => { socket.destroy(); reject(new Error("The closed fixture port was reused")); });
    socket.once("error", (error: NodeJS.ErrnoException) => error.code === "ECONNREFUSED" ? resolve() : reject(error));
  });
  await assertClosed();
  return { url: `http://127.0.0.1:${port}/unreachable.json`, assertClosed };
}
