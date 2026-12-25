import { describe, expect, it } from "vitest";
import type { Bounds } from "@/lib/geo-bounds";
import { stillAsFitted, type LastFit } from "./small-framing";

/** Whether the map is where the last fit put it, which a turned phone asks
 * before it fits again: a map the reader has moved is theirs. */

const bounds: Bounds = [[79.7, 5.9], [81.9, 9.8]];
const last: LastFit = { bounds, size: { width: 390, height: 844 }, covered: { top: 56, right: 0, bottom: 246, left: 0 } };
/** Worked out by hand: 342 by 494 pixels are left for the data, which is taller than that is wide, and its middle comes to
 * stand 95 pixels above the page's. */
const fitted = { lng: 80.8, lat: 7.103779, zoom: 6.462874, bearing: 0, pitch: 0 };

describe("a map after a fit", () => {
  it("is as fitted while nobody moves it", () => {
    expect(stillAsFitted(last, fitted)).toBe(true);
  });

  it("is not, once it is zoomed or dragged away", () => {
    expect(stillAsFitted(last, { ...fitted, zoom: fitted.zoom + 1 })).toBe(false);
    expect(stillAsFitted(last, { ...fitted, lng: fitted.lng + 0.8 })).toBe(false);
    expect(stillAsFitted(last, { ...fitted, lat: fitted.lat - 0.8 })).toBe(false);
    expect(stillAsFitted(last, { ...fitted, bearing: 40 })).toBe(false);
  });

  it("is, when a late letter moved the card by a hair after the fit", () => {
    const later = { ...last, covered: { ...last.covered!, bottom: 250 } };
    expect(stillAsFitted(later, fitted)).toBe(true);
  });

  it("is not where no fit was made, or none on a small page", () => {
    expect(stillAsFitted(null, fitted)).toBe(false);
    expect(stillAsFitted({ ...last, covered: null }, fitted)).toBe(false);
  });
});

/**
 * What the author's view held, on the same phone. Worked out by hand: 342 of
 * its pixels are left for the 1280 of the author's page, which is
 * log2(342 / 1280) = -1.904 of zoom, and the view's middle comes to stand 95
 * pixels above the page's.
 */
describe("a map that opened at its author's view", () => {
  const opened: LastFit = { view: { lng: 80.8, lat: 0, zoom: 8, bearing: 0, pitch: 0 }, size: last.size, covered: last.covered };
  const zoom = 8 + Math.log2(342 / 1280);
  // At the equator a pixel is as many degrees up as across.
  const stands = { lng: 80.8, lat: -(95 * 360) / (512 * 2 ** zoom), zoom, bearing: 0, pitch: 0 };

  it("is as it opened while nobody moves it, and not once it is", () => {
    expect(stillAsFitted(opened, stands)).toBe(true);
    expect(stillAsFitted(opened, { ...stands, zoom: 8 })).toBe(false);
    expect(stillAsFitted(opened, { ...stands, lat: 0 })).toBe(false);
  });
});

/**
 * The whole world is wider than an upright phone at the lowest zoom the map
 * goes to, where the world is as tall as the page: the fit asks for less and
 * the map holds it there, its middle on the equator. Worked out by hand: the
 * world is 512 pixels at zoom 0, so the page's 844 make that zoom
 * log2(844 / 512) = 0.721, and the 342 left for the data ask for -0.582.
 */
describe("a map of the whole world after a fit", () => {
  const world: Bounds = [[-180, -56], [180, 72]];
  const upright: LastFit = { ...last, bounds: world };
  const held = { lng: 0, lat: 0, zoom: Math.log2(844 / 512), bearing: 0, pitch: 0 };

  it("is as fitted where the map held the fit back", () => {
    expect(stillAsFitted(upright, held)).toBe(true);
  });

  it("is as fitted where the map names the other side of the date line", () => {
    // 412 pixels are left for half the world's 256, and the data's middle, at
    // 150 degrees, stands 136 pixels left of the page's: 59 degrees further.
    const side: LastFit = {
      bounds: [[60, -20], [240, 20]], size: { width: 844, height: 390 }, covered: { top: 56, right: 328, bottom: 56, left: 56 },
    };
    const lng = 150 + (136 * 360) / (412 * 2);
    expect(lng).toBeGreaterThan(180);
    expect(stillAsFitted(side, { ...held, lng: lng - 360, zoom: Math.log2(412 / 256) })).toBe(true);
  });

  it("is not once the reader moved it", () => {
    expect(stillAsFitted(upright, { ...held, zoom: held.zoom + 0.5 })).toBe(false);
    expect(stillAsFitted(upright, { ...held, lng: 30 })).toBe(false);
  });
});
