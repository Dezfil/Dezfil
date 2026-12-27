import { expect, it } from "vitest";
import { readPaintedStyle } from "./declaration";
it("declares the painted style, never the requested fallback", () => {
  expect(readPaintedStyle({ querySelector: () => null })).toBeNull();
  expect(readPaintedStyle({ querySelector: () => ({ getAttribute: () => "old-style" }) })).toBe("old-style");
});
