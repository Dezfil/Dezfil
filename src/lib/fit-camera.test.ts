import { describe, expect, it } from "vitest";
import { AUTHOR_FRAME, FIT_MAX_ZOOM, fitCamera, fitView, paddingAround, type FitCamera } from "./fit-camera";
import type { Bounds } from "./geo-bounds";

// The test's own Web Mercator, written from the projection's definition,
// to place a coordinate on the screen a camera shows.
const world = (lng: number, lat: number) => {
  const r = (lat * Math.PI) / 180;
  return [((lng + 180) / 360) * 512, (0.5 - Math.log((1 + Math.sin(r)) / (1 - Math.sin(r))) / (4 * Math.PI)) * 512];
};
function onScreen(camera: FitCamera, size: { width: number; height: number }, lng: number, lat: number) {
  const [x, y] = world(lng, lat);
  const [cx, cy] = world(camera.lng, camera.lat);
  const k = 2 ** camera.zoom;
  const b = (-camera.bearing * Math.PI) / 180;
  const dx = (x - cx) * k;
  const dy = (y - cy) * k;
  return [size.width / 2 + Math.cos(b) * dx - Math.sin(b) * dy, size.height / 2 + Math.sin(b) * dx + Math.cos(b) * dy];
}
function screenBox(camera: FitCamera, size: { width: number; height: number }, [[w, s], [e, n]]: Bounds) {
  const corners = [[w, n], [e, n], [e, s], [w, s]].map(([lng, lat]) => onScreen(camera, size, lng, lat));
  return {
    left: Math.min(...corners.map(([x]) => x)),
    right: Math.max(...corners.map(([x]) => x)),
    top: Math.min(...corners.map(([, y]) => y)),
    bottom: Math.max(...corners.map(([, y]) => y)),
  };
}
const even = (p: number) => ({ top: p, right: p, bottom: p, left: p });
const flat = { bearing: 0, pitch: 0 };

describe("fitCamera", () => {
  const card = { width: 990, height: 424 };

  it("fits a wide box to the frame's width inside the margin and centres it vertically", () => {
    const bounds: Bounds = [[-10, 40], [30, 50]];
    const camera = fitCamera(bounds, card, even(33), flat)!;
    const box = screenBox(camera, card, bounds);
    expect(box.left).toBeCloseTo(33, 6);
    expect(box.right).toBeCloseTo(990 - 33, 6);
    expect(box.top - 0).toBeGreaterThan(33);
    expect(box.top).toBeCloseTo(424 - box.bottom, 6);
  });

  it("fits a tall box to the frame's height and centres it horizontally", () => {
    const bounds: Bounds = [[-75, -55], [-66, -17]];
    const camera = fitCamera(bounds, card, even(33), flat)!;
    const box = screenBox(camera, card, bounds);
    expect(box.top).toBeCloseTo(33, 6);
    expect(box.bottom).toBeCloseTo(424 - 33, 6);
    expect(box.left).toBeCloseTo(990 - box.right, 6);
  });

  it("keeps the bearing and pitch, and fits the rotated box", () => {
    const bounds: Bounds = [[2.2, 48.8], [2.5, 48.9]];
    const camera = fitCamera(bounds, card, even(40), { bearing: 30, pitch: 45 })!;
    expect(camera.bearing).toBe(30);
    expect(camera.pitch).toBe(45);
    const box = screenBox(camera, card, bounds);
    const touches = [Math.abs(box.left - 40), Math.abs(box.top - 40)];
    expect(Math.min(...touches)).toBeLessThan(1e-6);
    expect(box.left).toBeGreaterThanOrEqual(40 - 1e-6);
    expect(box.top).toBeGreaterThanOrEqual(40 - 1e-6);
    expect(box.left).toBeCloseTo(990 - box.right, 6);
    expect(box.top).toBeCloseTo(424 - box.bottom, 6);
  });

  it("frames a single point at the closest zoom, centred", () => {
    const camera = fitCamera([[13.4, 52.52], [13.4, 52.52]], card, even(33), flat)!;
    expect(camera.zoom).toBe(FIT_MAX_ZOOM);
    expect(camera.lng).toBeCloseTo(13.4, 9);
    expect(camera.lat).toBeCloseTo(52.52, 9);
  });

  it("goes no closer than the limit for a tiny box", () => {
    const camera = fitCamera([[13.4, 52.52], [13.4001, 52.5201]], card, even(33), flat, 12)!;
    expect(camera.zoom).toBe(12);
  });

  it("centres the box in the padded window when the padding is uneven", () => {
    const bounds: Bounds = [[-10, 40], [30, 50]];
    const padding = { top: 20, right: 10, bottom: 80, left: 110 };
    const camera = fitCamera(bounds, card, padding, flat)!;
    const box = screenBox(camera, card, bounds);
    expect((box.left + box.right) / 2).toBeCloseTo((110 + 990 - 10) / 2, 6);
    expect((box.top + box.bottom) / 2).toBeCloseTo((20 + 424 - 80) / 2, 6);
  });

  it("answers nothing when the margin leaves no room", () => {
    expect(fitCamera([[0, 0], [1, 1]], { width: 100, height: 50 }, even(30), flat)).toBeNull();
  });
});

describe("the margin on a page that covers a part of its map", () => {
  const phone = { width: 390, height: 844 };

  it("is what is covered at each edge, and a little more", () => {
    const padding = paddingAround({ top: 56, right: 0, bottom: 246, left: 0 }, phone);
    expect(padding).toEqual({ top: 80, right: 24, bottom: 270, left: 24 });
    const bounds: Bounds = [[79, 5], [82, 10]];
    const box = screenBox(fitCamera(bounds, phone, padding, flat)!, phone, bounds);
    expect(box.top).toBeGreaterThan(56);
    expect(box.bottom).toBeLessThan(844 - 246);
  });

  it("gives way evenly where it would leave next to nothing, so that a fit always has room", () => {
    const small = { width: 300, height: 200 };
    const padding = paddingAround({ top: 60, right: 0, bottom: 130, left: 0 }, small);
    expect(small.height - padding.top - padding.bottom).toBeCloseTo(48, 6);
    expect(padding.top / padding.bottom).toBeCloseTo(84 / 154, 6);
    expect([padding.left, padding.right]).toEqual([24, 24]);
    expect(fitCamera([[79, 5], [82, 10]], small, padding, flat)).not.toBeNull();
  });
});

describe("fitView", () => {
  const phone = { width: 390, height: 844 };
  const padding = { top: 80, right: 24, bottom: 270, left: 24 };
  /** Where the author's page showed a place, off its middle, and where the phone shows it, off the middle of its open part. */
  const offMiddle = (camera: FitCamera, size: { width: number; height: number }, middle: [number, number], place: [number, number]) => {
    const [x, y] = onScreen(camera, size, ...place);
    return [x - middle[0], y - middle[1]];
  };

  it.each([
    ["flat and north up", { lng: 13.4, lat: 52.52, zoom: 11.2, bearing: 0, pitch: 0 }],
    ["turned and tilted", { lng: -74, lat: 40.7, zoom: 17.5, bearing: 38, pitch: 45 }],
  ])("shows all that the author's page showed, in the open part and no smaller than it must (%s)", (_name, view) => {
    const camera = fitView(view, phone, padding, view)!;
    expect([camera.bearing, camera.pitch]).toEqual([view.bearing, view.pitch]);
    // 342 of the phone's pixels are open for the 1280 of the author's page.
    const share = 342 / 1280;
    expect(2 ** (camera.zoom - view.zoom)).toBeCloseTo(share, 10);
    // The author's middle is the middle of the open part, 24 to 366 by 80 to 574.
    const middle = onScreen(camera, phone, view.lng, view.lat);
    expect(middle[0]).toBeCloseTo(195, 6);
    expect(middle[1]).toBeCloseTo(327, 6);
    // And a place near a corner of the author's page keeps its direction and its share of the way.
    const far = 0.4 / 2 ** (view.zoom - 8);
    const place: [number, number] = [view.lng + far, view.lat - far / 2];
    const there = offMiddle(view, AUTHOR_FRAME, [640, 360], place);
    const here = offMiddle(camera, phone, [195, 327], place);
    expect(here[0]).toBeCloseTo(there[0] * share, 6);
    expect(here[1]).toBeCloseTo(there[1] * share, 6);
  });

  it("goes by the height where the open part is the wider one", () => {
    const view = { lng: 0, lat: 0, zoom: 5, bearing: 0, pitch: 0 };
    const camera = fitView(view, { width: 844, height: 390 }, { top: 60, right: 100, bottom: 60, left: 60 }, view)!;
    expect(2 ** (camera.zoom - 5)).toBeCloseTo(270 / 720, 10);
  });

  it("answers nothing where the page leaves no room", () => {
    const view = { lng: 0, lat: 0, zoom: 5, bearing: 0, pitch: 0 };
    expect(fitView(view, { width: 40, height: 40 }, even(20), view)).toBeNull();
  });
});
