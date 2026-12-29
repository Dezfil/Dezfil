import { describe, expect, it } from "vitest";
import { popupHeight, popupPlace, popupWidth } from "./popup-in-frame";

/**
 * Where a pop-up stands on a small page: over its point and centred on it,
 * pushed in from the screen's edge and from the map's buttons, and under the
 * point where the page's name leaves no room above.
 */

const phone = { left: 0, right: 390, top: 56, bottom: 844, buttons: { right: 56, bottom: 380 } };
const size = { width: 200, height: 90 };

describe("a pop-up on a small page", () => {
  it("is centred over its point where there is room", () => {
    expect(popupPlace({ x: 195, y: 400 }, size, phone)).toEqual({ x: 195, below: false, up: 0 });
  });

  it("is pushed in from either edge", () => {
    expect(popupPlace({ x: 20, y: 600 }, size, phone).x).toBe(108);
    expect(popupPlace({ x: 380, y: 600 }, size, phone).x).toBe(282);
  });

  it("keeps clear of the map's buttons, and only beside them", () => {
    expect(popupPlace({ x: 70, y: 300 }, size, phone).x).toBe(56 + 8 + 100);
    // It ends 14 over its point, so it still begins beside the last button.
    expect(popupPlace({ x: 70, y: 380 + 14 + 89 }, size, phone).x).toBe(164);
    expect(popupPlace({ x: 70, y: 380 + 14 + 90 }, size, phone).x).toBe(108);
    // Under its point near the top.
    expect(popupPlace({ x: 70, y: 100 }, size, phone)).toEqual({ x: 164, below: true, up: 0 });
  });

  it("keeps clear of the builder's own buttons at the right, and only beside them", () => {
    const builder = { ...phone, far: { left: 334, bottom: 262 } };
    expect(popupPlace({ x: 380, y: 300 }, size, builder).x).toBe(334 - 8 - 100);
    expect(popupPlace({ x: 380, y: 262 + 14 + 90 }, size, builder).x).toBe(282);
    expect(popupWidth(builder)).toBe(262);
  });

  it("is no wider than the room beside the buttons, down to a width one can read", () => {
    expect(popupWidth(phone)).toBe(318);
    expect(popupWidth({ ...phone, right: 284, buttons: { right: 106, bottom: 256 } })).toBe(180);
  });

  it("is no higher than the room between the name and the foot", () => {
    expect(popupHeight(phone)).toBe(844 - 56 - 12);
    // At its highest it fills that room exactly, wherever its point is.
    const full = { width: 200, height: popupHeight(phone) };
    const { below, up } = popupPlace({ x: 195, y: 300 }, full, phone);
    expect(below).toBe(true);
    expect(300 + 14 - up).toBe(56 + 6);
  });

  it("goes under a point with no room between it and the name", () => {
    expect(popupPlace({ x: 195, y: 165 }, size, phone).below).toBe(true);
    expect(popupPlace({ x: 195, y: 167 }, size, phone).below).toBe(false);
  });

  it("keeps its close on the screen when it is wider than the room", () => {
    expect(popupPlace({ x: 150, y: 600 }, { width: 300, height: 90 }, { ...phone, right: 260 }).x).toBe(102);
  });

  it("comes up over its point where neither side of it has the room", () => {
    // A phone on its side, 390 high, its name down to 56. Eight rows make a
    // pop-up of 160: over a point at 225 it would reach to 51, into the name,
    // and under it to 399, past the screen.
    const side = { left: 0, right: 516, top: 56, bottom: 390, buttons: { right: 106, bottom: 256 } };
    const rows = { width: 240, height: 160 };
    expect(popupPlace({ x: 300, y: 225 }, rows, side)).toEqual({ x: 300, below: true, up: 15 });
    // It ends 6 above the foot from the first pixel on, and no sooner.
    expect(popupPlace({ x: 300, y: 210 }, rows, side)).toMatchObject({ below: true, up: 0 });
    expect(popupPlace({ x: 300, y: 211 }, rows, side)).toMatchObject({ below: true, up: 1 });
    // Over the point again as soon as that has the room.
    expect(popupPlace({ x: 300, y: 236 }, rows, side)).toMatchObject({ below: false, up: 0 });
  });

  it("keeps its close under the name when it is taller than the screen", () => {
    const side = { left: 0, right: 516, top: 56, bottom: 390, buttons: { right: 106, bottom: 256 } };
    // It would begin at 114 under its point, and goes no higher than 62.
    expect(popupPlace({ x: 300, y: 100 }, { width: 240, height: 500 }, side)).toMatchObject({ below: true, up: 52 });
  });
});
