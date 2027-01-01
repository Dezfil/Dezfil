// Four published maps, from a full one to a bare one, and what the
// small-screen suite reads off a page: where its parts are drawn, clipped as
// the reader sees them, and what a finger would hit.
import { expect, type Browser, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import { addLayer, createMap, patchLayer, patchMap, publishMap, routeHouse, seedCsv } from "./support";

/** The data's box: every seeded point lies on it or inside it. */
export const DATA_BOX = { west: 79.7, south: 5.9, east: 81.9, north: 9.8 };
export const LONG_NAME =
  "Water points and what each of them has yielded in every season from the spring of 2014 to the autumn of 2023, " +
  "with the depth of the well, along the lower river and its two canals";
export const GRADES = ["Orange pekoe", "Pekoe", "Broken", "Fannings", "Dust"];

export type MapKind = "legend" | "full" | "long" | "bare";
export const KINDS: MapKind[] = ["legend", "full", "long", "bare"];

/** The rows of the data, and the day of each, in milliseconds. */
export const ROWS = 80;
export const dayOf = (row: number): number => Date.UTC(2020, 0, 1 + row * 18);

function csv(): string {
  const rows = ["name,grade,depth,ts,lon,lat"];
  for (let i = 0; i < ROWS; i++) {
    // Two corners first, then a spread between them.
    const u = i === 0 ? 0 : i === 1 ? 1 : (i * 0.618) % 1;
    const v = i === 0 ? 0 : i === 1 ? 1 : (i * 0.381) % 1;
    const lon = DATA_BOX.west + u * (DATA_BOX.east - DATA_BOX.west);
    const lat = DATA_BOX.south + v * (DATA_BOX.north - DATA_BOX.south);
    const day = new Date(dayOf(i)).toISOString();
    rows.push(`Estate ${i},${GRADES[i % 5]},${10 + ((i * 37) % 190)},${day},${lon.toFixed(5)},${lat.toFixed(5)}`);
  }
  return `${rows.join("\n")}\n`;
}

const widget = (id: string, type: string, title: string, rest: Record<string, unknown>) => ({
  id, type, title, layerId: null, field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true, ...rest,
});

/** Where the point of this row lies. */
export function pointOf(row: number): [number, number] {
  const [, , , , lon, lat] = csv().split("\n")[row + 1].split(",");
  return [Number(lon), Number(lat)];
}

/** Publishes the four maps and answers with their links. */
export async function publishFour(page: Page, tag: string): Promise<Record<MapKind, { token: string; mapId: string; layerId: string }>> {
  await page.goto("/maps");
  const table = `small_${tag}`;
  await seedCsv(page, table, csv());
  const palette = [[31, 119, 180], [214, 96, 77], [90, 160, 90], [230, 170, 60], [140, 110, 180]];
  const out = {} as Record<MapKind, { token: string; mapId: string; layerId: string }>;
  for (const kind of KINDS) {
    const name = kind === "long" ? LONG_NAME : { legend: "Tea estates by grade", full: "Boreholes along the lower river", bare: "Outlines of the tea estates" }[kind];
    const mapId = await createMap(page, name);
    const layerId = await addLayer(page, mapId, "Estates", `SELECT * FROM ${table}`);
    await patchLayer(page, layerId, {
      inLegend: kind !== "bare",
      popup: ["name", "grade", "depth"],
      style: {
        fill: {
          type: "categorical", attribute: "grade", palette: "vivid",
          map: GRADES.map((value, i) => ({ value, color: { r: palette[i][0], g: palette[i][1], b: palette[i][2], a: 0.9 } })),
          other: { r: 180, g: 180, b: 180, a: 0.9 },
        },
        opacity: 1, fillOpacity: 1, stroke: { r: 12, g: 16, b: 24, a: 1 }, strokeOpacity: 1, strokeWidth: 0, pointRadius: 6,
      },
      ...(kind === "full" ? { filters: [{ kind: "timerange", field: "ts", min: null, max: null }] } : {}),
    });
    if (kind === "full") {
      await patchMap(page, mapId, {
        // A corner the small layout does not use.
        legendCorner: "top-right",
        timeline: { layerId, field: "ts", speed: 1 },
        widgets: [
          widget("w-count", "formula", "Boreholes in use", { layerId, unit: "wells", note: "Counted in the field" }),
          widget("w-depth", "histogram", "Depth in metres", { layerId, field: "depth" }),
          widget("w-grade", "category", "Grade", { layerId, field: "grade" }),
          widget("w-note", "note", "About", { note: "Collected by hand. [The method](https://example.com/method) is public." }),
        ],
      });
    }
    out[kind] = { token: await publishMap(page, mapId), mapId, layerId };
  }
  return out;
}

export interface Frame { width: number; height: number }

/** A reader's own context: signed out, with fingers. */
export async function phone(browser: Browser, baseURL: string, viewport: Frame, extra: Parameters<Browser["newContext"]>[0] = {}): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL, viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2, storageState: { cookies: [], origins: [] }, ...extra });
  await routeHouse(context, { basemapStyleStub: true });
  return { context, page: await context.newPage() };
}

export interface Part { name: string; group: string; left: number; top: number; right: number; bottom: number }

/** Every part of a published page as the reader sees it: its box, cut by
 * whatever scrolls or clips it. A part that is cut away entirely is not
 * there. Both layouts are read by the same marks. */
export function partsOf(page: Page): Promise<Part[]> {
  return page.evaluate(() => {
    const found: { name: string; group: string; left: number; top: number; right: number; bottom: number }[] = [];
    const add = (name: string, group: string, el: Element) => {
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") return;
      const box = el.getBoundingClientRect();
      let { left, top, right, bottom } = box;
      for (let up = el.parentElement; up; up = up.parentElement) {
        const s = getComputedStyle(up);
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        const clip = up.getBoundingClientRect();
        left = Math.max(left, clip.left); right = Math.min(right, clip.right);
        top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom);
      }
      // What a part loses to the screen's edge is told by the box itself.
      const cutByPage = up(el);
      if (cutByPage) { left = box.left; right = box.right; top = box.top; bottom = box.bottom; }
      if (right - left > 1 && bottom - top > 1) found.push({ name, group, left, top, right, bottom });
    };
    // Nothing between the part and the page scrolls: its own box counts.
    const up = (el: Element) => {
      for (let p = el.parentElement; p && !p.hasAttribute("data-published-view"); p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflowX !== "visible" || s.overflowY !== "visible") return false;
      }
      return true;
    };
    const root = document.querySelector("[data-published-view]")!;
    const each = (selector: string, name: (el: Element, i: number) => string, group?: string) =>
      root.querySelectorAll(selector).forEach((el, i) => add(name(el, i), group ?? name(el, i), el));
    each("header", () => "name");
    each("button[aria-label]", (el) => `button ${el.getAttribute("aria-label")}`, "buttons");
    each("footer", () => "credit");
    each("[data-testid=timeline]", () => "time strip");
    each("[data-map-legend]", () => "legend");
    each("[data-widget-card]", (el) => `card ${el.getAttribute("data-widget-card")}`);
    each("[data-layer-failed]", () => "failure");
    each("[data-layer-retry]", () => "retry");
    each("[data-viewer-card]", () => "the card");
    // A button that belongs to a part is that part's, not the map's.
    return found.filter((p) => !(p.group === "buttons" && !/^button (Zoom|Point north|Tilt|Back to flat|Fit|Basemap)/.test(p.name)));
  });
}

/** The pairs of parts that cover each other by more than a hairline. What
 * stands in the one card does not cover it. */
export function covering(parts: Part[]): string[] {
  const inCard = (p: Part) => p.name === "time strip" || p.name === "legend" || p.name.startsWith("card ");
  const out: string[] = [];
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => {
    if ((a.name === "the card" && inCard(b)) || (b.name === "the card" && inCard(a))) return;
    const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (wide > 1 && high > 1) out.push(`${a.name} and ${b.name} by ${Math.round(wide)} × ${Math.round(high)}`);
  }));
  return out;
}

export function offScreen(parts: Part[], { width, height }: Frame): string[] {
  return parts
    .filter((p) => p.left < -0.5 || p.top < -0.5 || p.right > width + 0.5 || p.bottom > height + 0.5)
    .map((p) => `${p.name} at ${[p.left, p.top, p.right, p.bottom].map(Math.round).join(" ")}`);
}

/** Opens a published page and waits until its parts have come to rest: the
 * fonts in, the widgets answered, the card where it stays. */
export async function openView(page: Page, token: string, query = ""): Promise<Part[]> {
  await page.goto(`/v/${token}${query}`);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  if (await page.locator("[data-widget-rail]").count()) await answered(page);
  return settled(page);
}

/** The cards' numbers answer the page as it stands. From the moment a filter
 * or the time strip changes until the server has answered they are the old
 * ones, and a histogram may get another range with the new ones. */
export async function answered(page: Page): Promise<void> {
  await expect(page.locator("[data-widget-rail]")).toHaveAttribute("data-values-state", "current", { timeout: 30_000 });
}

/** The parts once two readings in a row agree. */
export async function settled(page: Page): Promise<Part[]> {
  let last = "";
  let parts: Part[] = [];
  await expect.poll(async () => {
    parts = await partsOf(page);
    const now = JSON.stringify(parts);
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [150, 200, 250, 250] }).toBe(true);
  return parts;
}

/** A finger, as the browser hears one. Every touch carries the time the hand
 * made it at, so how fast a pull was does not hang on how fast the machine
 * passes it on. */
export class Finger {
  private at = 0;
  private constructor(private cdp: CDPSession) {}
  static async on(page: Page) { return new Finger(await page.context().newCDPSession(page)); }
  private send(type: "touchStart" | "touchMove" | "touchEnd", touchPoints: { x: number; y: number }[]) {
    return this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints, timestamp: this.at / 1000 });
  }
  private async wait(ms: number) {
    this.at += ms;
    await new Promise((r) => setTimeout(r, ms));
  }
  down(x: number, y: number) { this.at = Date.now(); return this.send("touchStart", [{ x, y }]); }
  async move(x: number, y: number, after = 16) { await this.wait(after); await this.send("touchMove", [{ x, y }]); }
  async up(after = 8) { await this.wait(after); await this.send("touchEnd", []); }
  /** From one point to another in steps, `pause` milliseconds between them,
   * held still for `hold` before it lets go. */
  async pull(from: { x: number; y: number }, to: { x: number; y: number }, { steps = 8, pause = 16, hold = 8 } = {}) {
    await this.down(from.x, from.y);
    for (let i = 1; i <= steps; i++) await this.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, pause);
    await this.up(hold);
  }
}

/** Where the painted map draws a place, from the camera it reports: its middle
 * is the middle of what the view's own padding leaves open. */
export async function onScreen(page: Page, places: [number, number][], frame: Frame): Promise<{ x: number; y: number }[]> {
  const camera = JSON.parse((await page.locator("[data-map-camera]").getAttribute("data-map-camera"))!) as
    { lng: number; lat: number; zoom: number; bearing: number; pitch: number; padding: { top: number; right: number; bottom: number; left: number } };
  expect([camera.bearing, camera.pitch], "a flat map with north up").toEqual([0, 0]);
  const world = 512 * 2 ** camera.zoom, { padding } = camera;
  const y = (lat: number) => (0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * world;
  return places.map(([lng, lat]) => ({
    x: (padding.left + frame.width - padding.right) / 2 + ((lng - camera.lng) / 360) * world,
    y: (padding.top + frame.height - padding.bottom) / 2 + y(lat) - y(camera.lat),
  }));
}

/** The controls in here that a finger's 44 pixels do not all answer to, each
 * with how far it does, wide and high. */
export const tooSmall = (page: Page, within: string, but = ":not(*)"): Promise<string[]> => page.evaluate(async ([within, but]) => {
  const out: string[] = [];
  const controls = [...document.querySelector(within)!.querySelectorAll<HTMLElement>("button, a, [role=slider]")]
    .filter((el) => !el.closest(but) && getComputedStyle(el).visibility !== "hidden");
  for (const el of controls) {
    el.scrollIntoView({ block: "center" });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = el.getBoundingClientRect();
    const hits = (x: number, y: number) => {
      const at = document.elementFromPoint(x, y);
      return at !== null && (at === el || el.contains(at));
    };
    // How far a finger may land from a point the control answers at.
    const reach = (dx: number, dy: number) => {
      let best = 0;
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
      let run = 0;
      for (let d = -70; d <= 70; d += 0.5) {
        run = hits(cx + dx * d, cy + dy * d) ? run + 0.5 : 0;
        best = Math.max(best, run);
      }
      return best;
    };
    const wide = Math.max(reach(1, 0), box.width >= 140 ? 140 : 0), high = reach(0, 1);
    if (wide < 43.5 || high < 43.5) out.push(`${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30)}: ${wide} × ${high}`);
  }
  return [...new Set(out)];
}, [within, but] as const);
