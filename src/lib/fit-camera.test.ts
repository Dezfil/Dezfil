import { describe, expect, it } from "vitest";
import { AUTHOR_FRAME, FIT_MAX_ZOOM, fitCamera, fitView, paddingAround, paddingBeside, type FitCamera } from "./fit-camera";
import type { Bounds } from "./geo-bounds";
import { coverCanvas } from "./world-cover";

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

describe("a fit beside what stands in the map's corners", () => {
  const phone = { width: 390, height: 844 };
  /** What the row with the name and the card leave of a phone, with the air of a fit. */
  const padding = { top: 84, right: 24, bottom: 109, left: 24 };
  /** The two columns of buttons: five at the left, four at the right. */
  const columns = [{ left: 12, top: 68, right: 56, bottom: 312 }, { left: 334, top: 68, right: 378, bottom: 262 }];
  const shownIn = (size: { width: number; height: number }, bounds: Bounds, beside: typeof padding, view = flat) => screenBox(fitCamera(bounds, size, beside, view)!, size, bounds);
  const clearOf = (box: { left: number; right: number; top: number; bottom: number }, parts: typeof columns) =>
    parts.every((part) => box.right <= part.left - 8 || box.left >= part.right + 8 || box.bottom <= part.top - 8 || box.top >= part.bottom + 8);
  /** How much of a box a part lies over, in square pixels. */
  const under = (box: (typeof columns)[number], part: (typeof columns)[number]) =>
    Math.max(0, Math.min(box.right, part.right) - Math.max(box.left, part.left)) * Math.max(0, Math.min(box.bottom, part.bottom) - Math.max(box.top, part.top));

  it("is the plain one where nothing lies over the data, to the pixel", () => {
    // Three times as wide as high: in the middle of the phone it is under both columns.
    expect(paddingBeside(columns, [[-3, -1], [3, 1]], phone, padding, flat)).toBe(padding);
    expect(paddingBeside([], [[-1, -1], [1, 1]], phone, padding, flat)).toBe(padding);
  });

  it("goes under the columns with data that would be smaller between them", () => {
    const square: Bounds = [[-1, -1], [1, 1]];
    expect(clearOf(shownIn(phone, square, padding), columns)).toBe(false);
    const beside = paddingBeside(columns, square, phone, padding, flat);
    // Under the shorter column: in the middle of that, it ends under the other too.
    expect(beside).toEqual({ ...padding, top: 262 + 16 });
    const box = shownIn(phone, square, beside);
    expect(clearOf(box, columns)).toBe(true);
    // As wide as without the buttons.
    expect(box.right - box.left).toBeCloseTo(342, 6);
  });

  it("goes between them with data that is high", () => {
    expect(paddingBeside(columns, [[-1, -2], [1, 2]], phone, padding, flat)).toEqual({ ...padding, left: 56 + 16, right: 390 - 334 + 16 });
    // So narrow that it has the whole height between them as it is.
    expect(paddingBeside(columns, [[-1, -4], [1, 4]], phone, padding, flat)).toBe(padding);
  });

  it("ends over a credit in the lower corner that the data would reach into", () => {
    const credit = [{ left: 184, top: 723, right: 382, bottom: 739 }], low = { ...padding, bottom: 93 }, high: Bounds = [[-1, -2], [1, 2]];
    expect(clearOf(shownIn(phone, high, low), credit)).toBe(false);
    const beside = paddingBeside(credit, high, phone, low, flat);
    expect(beside).toEqual({ ...low, bottom: 844 - 723 + 16 });
    expect(clearOf(shownIn(phone, high, beside), credit)).toBe(true);
  });

  it("goes by the data as a turned map shows it", () => {
    const turned = { bearing: 45, pitch: 0 }, flatWide: Bounds = [[-3, -1], [3, 1]];
    const beside = paddingBeside(columns, flatWide, phone, padding, turned);
    expect(beside).not.toBe(padding);
    expect(clearOf(shownIn(phone, flatWide, beside, turned), columns)).toBe(true);
  });

  it("shows the data at half of its size or larger, if not all of it, where a low phone's time strip leaves little room", () => {
    const low = { width: 320, height: 568 }, town: Bounds = [[13.1, 52.34], [13.76, 52.67]];
    // Three buttons and two at the left, four at the right, the credit, and the strip over the card.
    const parts = [{ left: 12, top: 68, right: 106, bottom: 212 }, { left: 264, top: 68, right: 308, bottom: 262 }, { left: 108, top: 449, right: 312, bottom: 463 }, { left: 12, top: 325, right: 308, bottom: 437 }];
    const plain = { top: 84, right: 24, bottom: 265, left: 24 };
    const [was, is] = [plain, paddingBeside(parts, town, low, plain, flat)].map((frame) => {
      const box = shownIn(low, town, frame), air = { left: box.left - 8, right: box.right + 8, top: box.top - 8, bottom: box.bottom + 8 };
      return { width: box.right - box.left, hidden: parts.reduce((sum, part) => sum + under(air, part), 0) / ((air.right - air.left) * (air.bottom - air.top)) };
    });
    expect(is.width / was.width).toBeGreaterThanOrEqual(0.5);
    expect(is.hidden).toBeLessThan(was.hidden * 0.8);
  });

  it("goes by where the map really draws the data near its lowest zoom", () => {
    // An island near the pole: under the buttons its middle would come nearer to the pole than the map lets it.
    const island: Bounds = [[-73, 59.8], [-11, 83.6]];
    const drawn = (frame: typeof padding) => {
      const asked = fitCamera(island, phone, frame, flat)!, box = screenBox({ ...asked, ...coverCanvas(asked, phone.height) }, phone, island);
      return columns.reduce((sum, part) => sum + under(box, part), 0);
    };
    expect(drawn(padding)).toBeGreaterThan(0);
    expect(drawn(paddingBeside(columns, island, phone, padding, flat))).toBe(0);
  });

  it("changes nothing where no frame is clear: the whole world on a phone, and a page with no room left", () => {
    // The map holds the world as high as the page, which is wider than the page.
    expect(paddingBeside(columns, [[-180, -60], [180, 70]], phone, padding, flat)).toBe(padding);
    const low = { width: 200, height: 260 };
    expect(paddingBeside([{ left: 12, top: 60, right: 188, bottom: 200 }], [[-1, -1], [1, 1]], low, { top: 60, right: 20, bottom: 80, left: 20 }, flat)).toEqual({ top: 60, right: 20, bottom: 80, left: 20 });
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
