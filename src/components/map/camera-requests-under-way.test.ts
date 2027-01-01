import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fitCamera, project, type FitPadding } from "@/lib/fit-camera";
import type { Bounds } from "@/lib/geo-bounds";
import { installDomHost } from "../testing/dom-host";
import { openingFrame } from "./opening-frame";
import { useCameraRequests, type FlyRequest } from "./use-camera-requests";

/**
 * Two of a canvas's camera moves at once. The map carries out one move at a
 * time and any other ends it where it is, so a view padding that changes
 * while a fit is on its way would leave the map between the view it started
 * from and its data. That happens as a map opens: the canvas can stand before
 * the page has read where its panels end. The map here keeps MapLibre's rule
 * and runs on a clock turned by hand.
 */

const SIZE = { width: 1440, height: 900 };
const WORLD = 512;
type Point = [number, number];
type Moved = { center?: Point; zoom?: number; bearing?: number; pitch?: number; padding?: FitPadding; duration?: number };
type Data = Record<string, unknown> | undefined;

const unprojectWorld = ([x, y]: Point): Point => [
  (x / WORLD) * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI,
];

class HandDrivenMap {
  padding: FitPadding;
  center: Point = [10, 30];
  zoom = 1.3;
  bearing = 0;
  pitch = 0;
  /** Someone who asks for less motion gets every move at once. */
  still = false;
  fits = 0;
  private move: { from: Required<Omit<Moved, "duration">>; to: Moved; passed: number; duration: number; data: Data } | null = null;
  private listeners = new Set<(event: Record<string, unknown>) => void>();

  constructor(padding: FitPadding, readonly size = SIZE) { this.padding = padding; }

  on(type: string, listener: (event: Record<string, unknown>) => void) { if (type === "moveend") this.listeners.add(listener); return this; }
  off(_type: string, listener: (event: Record<string, unknown>) => void) { this.listeners.delete(listener); return this; }
  get listening() { return this.listeners.size; }
  private ended(data: Data) { for (const listener of [...this.listeners]) listener({ type: "moveend", ...data }); }

  getContainer() {
    const { width, height } = this.size;
    return { clientWidth: width, clientHeight: height, closest: () => document.querySelector("[data-builder-phone]"), getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height }) };
  }
  getPadding() { return { ...this.padding }; }
  getBearing() { return this.bearing; }
  getPitch() { return this.pitch; }
  getCenter() { return { lng: this.center[0], lat: this.center[1] }; }
  getZoom() { return this.zoom; }
  isMoving() { return this.move !== null; }
  resize() {}

  /** The open part's middle, where the center is drawn. */
  private middle(): Point {
    const { left, right, top, bottom } = this.padding;
    return [(left + this.size.width - right) / 2, (top + this.size.height - bottom) / 2];
  }
  onScreen(ground: Point): Point {
    const [gx, gy] = project(...ground), [cx, cy] = project(...this.center), [mx, my] = this.middle(), scale = 2 ** this.zoom;
    return [mx + (gx - cx) * scale, my + (gy - cy) * scale];
  }
  unproject([x, y]: Point) {
    const [cx, cy] = project(...this.center), [mx, my] = this.middle(), scale = 2 ** this.zoom;
    const [lng, lat] = unprojectWorld([cx + (x - mx) / scale, cy + (y - my) / scale]);
    return { lng, lat };
  }

  /** What every move, and every hand on the map, does to the move before it. */
  stop() {
    const ended = this.move;
    this.move = null;
    if (ended) this.ended(ended.data);
  }
  easeTo(to: Moved, data?: Data) {
    this.stop();
    this.move = { from: { center: this.center, zoom: this.zoom, bearing: this.bearing, pitch: this.pitch, padding: this.padding }, to, passed: 0, duration: this.still ? 0 : (to.duration ?? 500), data };
    if (this.move.duration === 0) this.pass(0);
    return this;
  }
  flyTo(to: Moved, data?: Data) { return this.easeTo(to, data); }
  fitBounds(bounds: Bounds, asked: Moved & { padding: number | FitPadding; maxZoom: number }, data?: Data) {
    this.fits++;
    const { left, right, top, bottom } = this.padding;
    const margin = typeof asked.padding === "number" ? { top: asked.padding, right: asked.padding, bottom: asked.padding, left: asked.padding } : asked.padding;
    const at = fitCamera(bounds, { width: this.size.width - left - right, height: this.size.height - top - bottom }, margin, { bearing: 0, pitch: 0 }, asked.maxZoom);
    return at ? this.easeTo({ center: [at.lng, at.lat], zoom: at.zoom, duration: asked.duration }, data) : this;
  }
  jumpTo({ center, zoom, padding }: { center?: { lng: number; lat: number }; zoom?: number; padding?: FitPadding }, data?: Data) {
    this.stop();
    if (center) this.center = [center.lng, center.lat];
    if (zoom !== undefined) this.zoom = zoom;
    if (padding) this.padding = padding;
    this.ended(data);
    return this;
  }
  /** Time goes by. */
  pass(ms: number) {
    const move = this.move;
    if (!move) return;
    move.passed += ms;
    const k = move.duration === 0 ? 1 : Math.min(1, move.passed / move.duration), { from, to } = move;
    const between = (a: number, b: number) => a + (b - a) * k;
    if (to.center) this.center = [between(from.center[0], to.center[0]), between(from.center[1], to.center[1])];
    for (const one of ["zoom", "bearing", "pitch"] as const) if (to[one] !== undefined) this[one] = between(from[one], to[one]);
    if (to.padding) this.padding = Object.fromEntries(Object.entries(to.padding).map(([side, value]) => [side, between(from.padding[side as keyof FitPadding], value)])) as unknown as FitPadding;
    if (k === 1) { this.move = null; this.ended(move.data); }
  }
  settle() { for (let n = 0; n < 500 && this.move; n++) this.pass(16); }
  /** A hand takes the map and lets it go somewhere else. */
  drag(center: Point, zoom: number) { this.stop(); this.center = center; this.zoom = zoom; this.ended({ originalEvent: {} }); }
}

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

/** Where the canvas stands before the page has read its panels' edges, and after. */
const GUESSED: FitPadding = { top: 62, right: 14, bottom: 14, left: 438 };
const READ: FitPadding = { top: 62, right: 14, bottom: 14, left: 82 };
const DATA: Bounds = [[4, 44], [16, 54]];
const CORNERS: Point[] = [[4, 44], [16, 54]];

function canvas(padding = GUESSED, still = false, size = SIZE) {
  const host = installDomHost();
  const map = new HandDrivenMap(padding, size);
  map.still = still;
  function Canvas(props: { fitBounds: Bounds | null; flyTo: FlyRequest | null; padding: FitPadding; timelineOpen: boolean }) {
    const mapRef = useRef(map as never);
    useCameraRequests({ mapRef, covered: undefined, ...props });
    return null;
  }
  const at = host.document.createElement("div");
  host.document.body.appendChild(at);
  const root = createRoot(at as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  const page = { fitBounds: null as Bounds | null, flyTo: null as FlyRequest | null, padding, timelineOpen: false };
  const render = (change: Partial<typeof page>) => act(() => root.render(createElement(Canvas, Object.assign(page, change))));
  return { host, map, render };
}

/** The data fills what the panels leave open, 64 pixels of air around it. */
function expectFramed(map: HandDrivenMap, padding: FitPadding) {
  expect(map.padding).toEqual(padding);
  const [[left, bottom], [right, top]] = CORNERS.map((corner) => map.onScreen(corner));
  const air = [left - padding.left, SIZE.width - padding.right - right, top - padding.top, SIZE.height - padding.bottom - bottom];
  expect(Math.min(...air)).toBeCloseTo(64, 3);
  expect(air[0]).toBeCloseTo(air[1], 3);
  expect(air[2]).toBeCloseTo(air[3], 3);
}

describe("a fit on its way when the view padding changes", () => {
  it.each([0, 16, 450, 880])("ends on the data in the new open part, the change coming %i ms in", (ms) => {
    const { map, render } = canvas();
    render({ fitBounds: DATA });
    map.pass(ms);
    render({ padding: READ });
    map.settle();
    expectFramed(map, READ);
  });

  it("ends there when the padding changes again and again", () => {
    const { map, render } = canvas();
    render({ fitBounds: DATA });
    for (const left of [402, 238, 82]) { map.pass(100); render({ padding: { ...READ, left } }); }
    map.settle();
    expectFramed(map, READ);
    expect(map.listening).toBe(0);
  });

  it("does not jerk the picture as the padding is taken", () => {
    const { map, render } = canvas();
    render({ fitBounds: DATA });
    map.pass(300);
    const before = map.onScreen([10, 49]);
    render({ padding: READ });
    const after = map.onScreen([10, 49]);
    expect(after[0]).toBeCloseTo(before[0], 6);
    expect(after[1]).toBeCloseTo(before[1], 6);
  });

  it("is made once more where both change in one step", () => {
    const { map, render } = canvas();
    render({ fitBounds: DATA, padding: READ });
    map.settle();
    expectFramed(map, READ);
  });

  it("ends on the data at once for someone who asks for less motion", () => {
    const { map, render } = canvas(GUESSED, true);
    render({ fitBounds: DATA });
    render({ padding: READ });
    expect(map.fits).toBe(1);
    expect(map.listening).toBe(0);
  });
});

describe("a flight to a point on its way when the view padding changes", () => {
  it("lands on the point, in the middle of the new open part", () => {
    const { map, render } = canvas();
    render({ flyTo: { lng: 13.4, lat: 52.5, zoom: 14 } });
    map.pass(200);
    render({ padding: READ });
    map.settle();
    expect(map.zoom).toBeCloseTo(14, 6);
    const [x, y] = map.onScreen([13.4, 52.5]);
    expect(x).toBeCloseTo((82 + SIZE.width - 14) / 2, 3);
    expect(y).toBeCloseTo((62 + SIZE.height - 14) / 2, 3);
  });
});

describe("a fit asked for while the padding still glides", () => {
  it("frames the open part the page has now, not the one half way", () => {
    const { map, render } = canvas();
    render({ padding: READ });
    map.pass(100);
    render({ fitBounds: DATA });
    map.settle();
    expectFramed(map, READ);
  });
});

describe("a time strip that comes after the map has opened", () => {
  /** The builder on a phone, its row at the top and its card at the foot, and
   * the strip as it stands over the card. */
  const PHONE = { width: 390, height: 844 }, EDGES: FitPadding = { top: 60, right: 0, bottom: 85, left: 0 }, BEFORE = { ...EDGES, bottom: 404 };
  /** From north to south, as high as the page lets it be. */
  const ROAD: Bounds = [[9, 40], [12, 56]];
  const opened = (padding = EDGES, wide = false) => {
    const made = canvas(padding, false, wide ? SIZE : PHONE), strip = made.host.document.createElement("div"), buttons = made.host.document.createElement("div"), { body } = made.host.document;
    if (!wide) body.setAttribute("data-builder-phone", "foot");
    strip.setAttribute("data-time-dock", "");
    buttons.setAttribute("data-builder-buttons", "left");
    Object.assign(strip, { offsetWidth: 366, offsetHeight: 112, getBoundingClientRect: () => (wide ? { left: 98, top: 760, right: 1398, bottom: 870 } : { left: 12, top: 601, right: 378, bottom: 713 }) });
    Object.assign(buttons, { offsetWidth: 44, offsetHeight: 244, getBoundingClientRect: () => ({ left: 12, top: 68, right: 56, bottom: 312 }) });
    body.appendChild(buttons);
    return { ...made, render: (change: Parameters<typeof made.render>[0]) => {
      if (change.timelineOpen) body.appendChild(strip);
      if (change.timelineOpen === false) strip.remove();
      made.render(change);
    } };
  };
  const arranged = (map: HandDrivenMap) => { vi.advanceTimersByTime(500); map.settle(); };
  /** Where the data ends on the screen: with a little air over the strip, once the frame was made again. */
  const end = (map: HandDrivenMap) => Math.round(map.onScreen([9, 40])[1]);
  afterEach(() => { vi.useRealTimers(); });

  it.each([["still on its way", 300], ["at its end", 2_000]])("has the opening frame made again, with that %s", (_, ms) => {
    vi.useFakeTimers();
    const { map, render } = opened();
    render({ fitBounds: openingFrame(ROAD) });
    map.pass(ms);
    render({ timelineOpen: true });
    arranged(map);
    expect([map.fits, end(map)]).toEqual([2, 601 - 16]);
    // That was the opening. Closed and opened again, the strip moves nothing.
    render({ timelineOpen: false });
    render({ timelineOpen: true });
    arranged(map);
    expect(map.fits).toBe(2);
  });

  it("has it made again where the panels' edges were read on the way", () => {
    vi.useFakeTimers();
    const { map, render } = opened(BEFORE);
    render({ fitBounds: openingFrame(ROAD) });
    map.pass(100);
    render({ padding: EDGES });
    map.pass(100);
    render({ timelineOpen: true });
    arranged(map);
    expect(end(map)).toBe(601 - 16);
  });

  it("leaves a map as it opened where the strip hides none of the data", () => {
    vi.useFakeTimers();
    const { map, render } = opened();
    // Along the equator, far over the strip.
    render({ fitBounds: openingFrame([[-20, -1], [20, 1]]) });
    map.settle();
    const { center, zoom } = map;
    render({ timelineOpen: true });
    arranged(map);
    expect([map.fits, map.center, map.zoom]).toEqual([1, center, zoom]);
  });

  it("moves nothing in a wide window, where the builder stores the view for everybody", () => {
    vi.useFakeTimers();
    const { map, render } = opened(READ, true);
    render({ fitBounds: openingFrame(ROAD) });
    map.settle();
    expect(Math.round(SIZE.height - READ.bottom - map.onScreen([9, 40])[1])).toBe(64);
    untouched(map, render);
  });

  /** The map as it is once the strip has come, and as it is a good while later. */
  const untouched = (map: HandDrivenMap, render: ReturnType<typeof opened>["render"]) => {
    const { center, zoom, fits } = map;
    render({ timelineOpen: true });
    for (let n = 0; n < 10; n++) arranged(map);
    expect([map.fits, map.center, map.zoom]).toEqual([fits, center, zoom]);
  };

  it("moves nothing where the strip comes late: the page has long been in use", () => {
    vi.useFakeTimers();
    const { map, render } = opened();
    render({ fitBounds: openingFrame(ROAD) });
    map.settle();
    vi.advanceTimersByTime(6_000);
    untouched(map, render);
  });

  it.each([["a page that opened in a view of its own", false], ["a page that opened framed", true]])("moves nothing after a frame that was asked for on %s: the Fit button, a layer's zoom, a layer that was added", (_, framed) => {
    vi.useFakeTimers();
    const { map, render } = opened();
    if (framed) { render({ fitBounds: openingFrame(ROAD) }); map.settle(); }
    render({ fitBounds: [...ROAD] });
    map.settle();
    untouched(map, render);
  });

  it.each([["turned", false], ["turned", true], ["tilted", false], ["tilted", true]])("moves no map that was %s meanwhile (still on its way there: %s)", (how, gliding) => {
    vi.useFakeTimers();
    const { map, render } = opened(), to = how === "turned" ? { bearing: 40 } : { pitch: 55 };
    render({ fitBounds: openingFrame(ROAD) });
    map.settle();
    map.easeTo({ ...to, duration: 450 });
    if (!gliding) map.settle();
    const { center, zoom } = map;
    render({ timelineOpen: true });
    // Time enough for the strip, and the map has not drawn the first picture of its turn.
    vi.advanceTimersByTime(1_000);
    expect(map.fits).toBe(1);
    for (let n = 0; n < 10; n++) arranged(map);
    expect([map.fits, map.center, map.zoom, map.bearing, map.pitch]).toEqual([1, center, zoom, "bearing" in to ? 40 : 0, "pitch" in to ? 55 : 0]);
  });

  it.each(["a hand", "a hand, after the strip", "a flight", "a flight, after the strip", "another fit", "another fit, after the strip"])("moves no map that was moved by %s", (by) => {
    vi.useFakeTimers();
    const { map, render } = opened(), late = by.endsWith("after the strip");
    render({ fitBounds: openingFrame(ROAD) });
    map.settle();
    if (late) { render({ timelineOpen: true }); vi.advanceTimersByTime(50); }
    if (by.startsWith("a hand")) map.drag([-60, -10], 5);
    else render(by.startsWith("a flight") ? { flyTo: { lng: 13.4, lat: 52.5, zoom: 14 } } : { fitBounds: [[4, 44], [5, 45]] });
    map.settle();
    const { center, zoom, fits } = map;
    if (!late) render({ timelineOpen: true });
    arranged(map);
    expect([map.center, map.zoom, map.fits]).toEqual([center, zoom, fits]);
  });

  it("is waited for where the strip was there as the map opened: nothing more to do", () => {
    vi.useFakeTimers();
    const { map, render } = opened();
    render({ fitBounds: openingFrame(ROAD), timelineOpen: true });
    arranged(map);
    expect([map.fits, end(map)]).toEqual([1, 601 - 16]);
  });
});

describe("a map somebody has moved", () => {
  it("is not taken back to its data by a padding that changes afterwards", () => {
    const { map, render } = canvas();
    render({ fitBounds: DATA });
    map.pass(300);
    map.drag([-60, -10], 5);
    render({ padding: READ });
    map.settle();
    expect(map.fits).toBe(1);
    expect(map.zoom).toBe(5);
    expect(map.center).toEqual([-60, -10]);
    expect(map.padding).toEqual(READ);
  });

  it("nor is one whose fit had ended, or that another move took over", () => {
    const { map, render } = canvas();
    render({ fitBounds: DATA });
    map.settle();
    const { center, zoom } = map;
    render({ padding: READ });
    map.settle();
    expect([map.fits, map.center, map.zoom]).toEqual([1, center, zoom]);
    render({ fitBounds: [...DATA] as Bounds });
    map.pass(200);
    map.easeTo({ zoom: 9 });
    render({ padding: GUESSED });
    map.settle();
    expect(map.fits).toBe(2);
    expect(map.listening).toBe(0);
  });
});
