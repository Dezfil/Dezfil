import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fitLegendWidth, LEGEND_MAX_WIDTH } from "./legend-fit";

/** The width a legend takes for itself, while the stage around it holds it
 * narrower or lower than it would be. A row breaks at the width the card has
 * then, so a legend measured in its hold would keep that width after it. */

class Box {
  style: Record<string, string> = {};
  scrollTop = 0;
  children: Box[] = [];
  textContent = "";
  classList = { contains: () => false };
  constructor(private readonly wide: () => number, private readonly wants = 0) {}
  get offsetWidth() { return this.wide(); }
  get scrollWidth() { return Math.min(this.wants, this.wide()); }
  getBoundingClientRect() { return { left: 0, top: 0, right: this.wide(), bottom: 14, width: this.wide(), height: 14 }; }
  querySelectorAll() { return this.children; }
}
const px = (value: string | undefined) => (value ? parseFloat(value) : NaN);

/** A card with one row as long as `wants`, which its width cuts. */
function card(wants: number) {
  const held: Box = new Box(() => Math.min(px(held.style.width) || LEGEND_MAX_WIDTH, px(held.style.maxWidth) || Infinity));
  const row = new Box(() => held.offsetWidth - 30);
  row.children = [new Box(() => Math.min(wants, held.offsetWidth - 30), wants)];
  held.children = [row];
  return held;
}
const fit = (held: Box) => fitLegendWidth(held as unknown as HTMLElement, { rows: ["row"], fluid: [] });

beforeEach(() => {
  vi.stubGlobal("HTMLElement", Box);
  vi.stubGlobal("CSS", { escape: (name: string) => name });
  vi.stubGlobal("getComputedStyle", () => ({ columnGap: "0px", whiteSpace: "nowrap" }));
});
afterEach(() => vi.unstubAllGlobals());

it("is as wide as its longest line", () => {
  expect([fit(card(170)), fit(card(100)), fit(card(400))]).toEqual([200, 180, 240]);
});

it("takes its own width while the map holds it narrower, and is held as before", () => {
  const held = card(196);
  Object.assign(held.style, { maxWidth: "190px", maxHeight: "300px" });
  held.scrollTop = 40;
  expect(fit(held)).toBe(226);
  expect(held.style).toMatchObject({ width: "226px", maxWidth: "190px", maxHeight: "300px" });
  expect(held.scrollTop).toBe(40);
});
