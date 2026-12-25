import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CARDS_DAYLIGHT, dockStart, FULL_BAR } from "./use-dock-start";
import { CLEARANCE_GAP, horizontalCollision } from "./use-lift-clearance";

/**
 * The timeline docked beside the widget cards. The builder's stylesheet
 * names the free foot between the stage's left inset (or a lower-left
 * legend the whole bar fits beside) and the cards; the bar centers in it
 * and is never wider. Laid out here from the live stylesheets at the stage
 * widths of 1280, 1440 and 1920 px windows, since the node host lays out
 * nothing.
 */

const read = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const STAGE = read("src/components/builder/MapBuilder.module.css");
const BAR = read("src/components/map/TimelineBar.module.css");
const WIDGETS = read("src/components/widgets/Widgets.module.css");
const rule = (css: string, selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, `${selector} not found where this check expects it`).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("}", at));
};
const value = (body: string, property: string) => {
  const match = new RegExp(`[\\s;{]${property}:\\s*([^;]+);`).exec(body);
  expect(match, `${property} not found where this check expects it`).not.toBeNull();
  return match![1].trim();
};
const FOOT = rule(STAGE, ".canvasCol[data-cards]");
const CARDS = Number(/--cards-width:\s*(\d+)px/.exec(read("src/app/globals.css"))![1]);
const RAIL_RIGHT = Number(/^calc\((\d+)px \+ var\(--stage-stack-right, 0px\)\)$/.exec(value(rule(WIDGETS, ".rail"), "right"))![1]);
const START = parseFloat(value(FOOT, "--foot-start"));
const END = Number(/^calc\((\d+)px \+ var\(--stage-stack-right\) \+ var\(--cards-width\)\)$/.exec(value(FOOT, "--foot-end"))![1]);

/** The stage of a window that wide with the inspector open, and what stands at its foot. */
function layOut(window: number, { stack = 0, legend = 0 } = {}) {
  const stage = window - 438 - 14;
  const cards = { left: stage - RAIL_RIGHT - stack - CARDS };
  const card = legend ? { left: 16, right: 16 + legend } : null;
  const start = (card && dockStart({ left: 0 }, card, cards)) ?? START;
  const end = END + stack + CARDS;
  const center = stage / 2 + (start - end) / 2;
  const width = Math.min(FULL_BAR, stage - start - end);
  return { stage, cards, card, dock: { left: center - width / 2, right: center + width / 2, width } };
}

describe("the timeline beside the widget cards", () => {
  it.each([[1280, 0], [1440, 0], [1920, 0], [1280, 48], [1440, 48], [1920, 48]])("ends before the cards in a window %i px wide with a %i px control stack", (window, stack) => {
    const { dock, cards } = layOut(window, { stack });
    expect(dock.right).toBeLessThanOrEqual(cards.left - CARDS_DAYLIGHT);
    expect(dock.left).toBeGreaterThanOrEqual(START);
    expect(dock.width).toBeGreaterThan(400);
  });

  it("keeps its full width where there is room for it", () => {
    expect(layOut(1440).dock.width).toBe(FULL_BAR);
    expect(layOut(1920).dock.width).toBe(FULL_BAR);
    expect(layOut(1280).dock.width).toBeLessThan(FULL_BAR);
  });

  it("stands beside a lower-left legend on a wide stage, which then need not lift", () => {
    const { dock, card } = layOut(1920, { legend: 240 });
    expect(horizontalCollision(dock, card!)).toBe(false);
  });

  it("goes under the legend, which lifts, where the whole bar does not fit beside it", () => {
    const { dock, card } = layOut(1440, { legend: 240 });
    expect(dock.left).toBeLessThan(card!.right);
    expect(horizontalCollision(dock, card!)).toBe(true);
  });

  it("leaves the stage's own center in charge while there are no cards", () => {
    expect(value(rule(STAGE, ".timelineDock"), "left")).toBe("var(--foot-center, 50%)");
    expect(value(rule(STAGE, ".timelineDock"), "max-width")).toBe("var(--foot-width, none)");
    expect(value(rule(STAGE, ":global(body[data-map-full]) .timelineDock"), "left"))
      .toBe("var(--foot-center, calc(50% + (var(--stage-left) - var(--gutter)) / 2))");
    // Named only by the stage with cards: anywhere else the fallbacks stand.
    expect([...STAGE.matchAll(/--foot-center:/g)]).toHaveLength(1);
    expect([...STAGE.matchAll(/--foot-width:/g)]).toHaveLength(1);
    // The status pill follows the timeline there, and only there.
    const docked = rule(STAGE, ".canvasCol[data-cards][data-docked]");
    expect([value(docked, "--pill-center"), value(docked, "--pill-width")]).toEqual(["var(--foot-center)", "var(--foot-width)"]);
    expect([...STAGE.matchAll(/--pill-(center|width):/g)]).toHaveLength(2);
    expect(WIDGETS).not.toMatch(/--foot-(center|width|clear):/);
  });

  it("reads the same lengths as the stylesheets", () => {
    expect(value(rule(BAR, ".bar"), "width")).toContain(`min(${FULL_BAR}px,`);
    expect(END).toBe(RAIL_RIGHT + CARDS_DAYLIGHT);
    expect(value(rule(WIDGETS, ".rail"), "width")).toBe("var(--cards-width)");
    expect(value(FOOT, "--foot-center")).toBe("calc(50% + (var(--foot-start) - var(--foot-end)) / 2)");
    expect(value(FOOT, "--foot-width")).toBe("calc(100% - var(--foot-start) - var(--foot-end))");
  });
});

describe("dockStart", () => {
  const cards = { left: 1204 };
  it("begins past the legend and its daylight, from the stage's edge", () => {
    expect(dockStart({ left: 0 }, { right: 256 }, cards)).toBe(256 + CLEARANCE_GAP);
    expect(dockStart({ left: 100 }, { right: 356 }, { left: 1304 })).toBe(256 + CLEARANCE_GAP);
  });
  it("is null as soon as the whole bar no longer fits", () => {
    const right = cards.left - CARDS_DAYLIGHT - FULL_BAR - CLEARANCE_GAP;
    expect(dockStart({ left: 0 }, { right }, cards)).toBe(right + CLEARANCE_GAP);
    expect(dockStart({ left: 0 }, { right: right + 1 }, cards)).toBeNull();
  });
});
