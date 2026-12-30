/**
 * A map renderer for a test: where it looks and how that is drawn on its
 * place, in the same projection as the real one, and nothing drawn. Moves
 * happen at once.
 */
export const PLACE = { width: 800, height: 600 };
const TILE = 512;

type Point = { x: number; y: number };
type Padding = number | { left: number; right: number; top: number; bottom: number };

/** On the whole world as one square of side 1. */
const flat = (lng: number, lat: number): Point => {
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: (lng + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
};
const round = ({ x, y }: Point) => ({ lng: x * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI });

export class MercatorMap {
  static last: MercatorMap | null = null;
  readonly doubleClickZoom = { disable() {} };
  /** What a press on the map meets, by the layer's source. */
  hits: { source: string; id: number }[] = [];
  private readonly told = new Map<string, ((event: unknown) => void)[]>();
  private readonly container: { querySelectorAll: (selector: string) => unknown[] };
  private readonly canvas = { style: {} };
  private middle: Point;
  private zoom: number;
  constructor({ container, center, zoom }: { container: MercatorMap["container"]; center: [number, number]; zoom: number }) {
    this.container = container;
    this.middle = flat(...center);
    this.zoom = zoom;
    MercatorMap.last = this;
  }
  private get world() { return TILE * 2 ** this.zoom; }
  on(type: string, run: (event: unknown) => void) { this.told.set(type, [...(this.told.get(type) ?? []), run]); return this; }
  off(type: string, run: (event: unknown) => void) { this.told.set(type, (this.told.get(type) ?? []).filter((one) => one !== run)); return this; }
  tell(type: string, event: object = {}) { for (const run of this.told.get(type) ?? []) run({ type, ...event }); }

  project([lng, lat]: [number, number]): Point {
    const p = flat(lng, lat);
    return { x: (p.x - this.middle.x) * this.world + PLACE.width / 2, y: (p.y - this.middle.y) * this.world + PLACE.height / 2 };
  }
  unproject([x, y]: [number, number]) {
    return round({ x: (x - PLACE.width / 2) / this.world + this.middle.x, y: (y - PLACE.height / 2) / this.world + this.middle.y });
  }
  getBounds() {
    const nw = this.unproject([0, 0]), se = this.unproject([PLACE.width, PLACE.height]);
    return { getWest: () => nw.lng, getNorth: () => nw.lat, getEast: () => se.lng, getSouth: () => se.lat };
  }
  getCenter() { return round(this.middle); }
  getZoom() { return this.zoom; }
  /** By code, or with `event` by the person. */
  jumpTo({ center, zoom }: { center?: { lng: number; lat: number }; zoom?: number }, event: object = {}) {
    this.tell("movestart", event);
    if (zoom !== undefined) this.zoom = zoom;
    if (center) this.middle = flat(center.lng, center.lat);
    this.tell("move", event);
    this.tell("moveend", event);
  }
  fitBounds([[west, south], [east, north]]: [[number, number], [number, number]], { padding = 0, maxZoom = 22 }: { padding?: Padding; maxZoom?: number }) {
    const p = typeof padding === "number" ? { left: padding, right: padding, top: padding, bottom: padding } : padding;
    const nw = flat(west, north), se = flat(east, south);
    const zoom = Math.min(maxZoom, Math.log2(Math.min(
      (PLACE.width - p.left - p.right) / (se.x - nw.x), (PLACE.height - p.top - p.bottom) / (se.y - nw.y)) / TILE));
    const world = TILE * 2 ** zoom;
    this.jumpTo({ zoom, center: round({
      x: (nw.x + se.x) / 2 - (p.left - p.right) / 2 / world, y: (nw.y + se.y) / 2 - (p.top - p.bottom) / 2 / world,
    }) });
  }

  getContainer() { return this.container; }
  getCanvas() { return this.canvas; }
  getLayer() { return {}; }
  queryRenderedFeatures() { return this.hits; }
  isStyleLoaded() { return false; }
  setStyle() {}
  remove() { if (MercatorMap.last === this) MercatorMap.last = null; }
}
