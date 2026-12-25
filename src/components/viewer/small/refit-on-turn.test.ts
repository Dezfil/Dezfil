import { describe, expect, it } from "vitest";
import type { Bounds } from "@/lib/geo-bounds";
import { stillAsFitted, type LastFit } from "./refit-on-turn";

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
