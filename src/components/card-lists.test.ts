import { describe, expect, it } from "vitest";
import { cssRules } from "./testing/css-rules";

/**
 * The cards of Maps, Projects, Workflows, Templates and Data share the width
 * of their row. The host has no layout, so the rows are worked out here from
 * the rule the stylesheet states, as a browser fills a grid.
 */

const body = (selector: string) => cssRules("src/components/gallery.module.css").find((rule) => rule.selector === selector)?.body ?? "";
const columns = /grid-template-columns:\s*repeat\(auto-fill, minmax\((\d+)px, 1fr\)\)/.exec(body(".grid"));
const gapOf = (selector: string) => Number(/gap:\s*(\d+)px/.exec(body(selector))?.[1]);
/** The side bar and the page's edges beside the cards. */
const BESIDE = 120;

const row = (window: number, gap: number) => {
  const width = window - BESIDE, least = Number(columns?.[1]);
  const many = Math.floor((width + gap) / (least + gap));
  return { many, each: (width - gap * (many - 1)) / many };
};

it("the cards of a project's page are laid out as those of the lists", () => {
  const own = cssRules("src/components/projects/HomeSections.module.css").find((rule) => rule.selector === ".grid")!.body;
  expect(own).toMatch(/composes: dataGrid from "\.\.\/gallery\.module\.css"/);
  expect(own).not.toMatch(/grid-template-columns/);
});

describe.each([[".grid"], [".dataGrid"]])("the cards of a list, %s", (selector) => {
  it.each([[768, 2], [1024, 3], [1280, 3], [1440, 4]])("fill the page of a window %d wide with %d in a row", (window, many) => {
    const cards = row(window, gapOf(selector));
    expect(cards.many).toBe(many);
    expect(cards.each).toBeGreaterThan(288);
    expect(cards.each).toBeLessThanOrEqual(380);
  });

  it("have no width of their own", () => {
    expect(columns, "the grid's columns share the row").not.toBeNull();
    if (selector !== ".grid") expect(body(selector)).not.toMatch(/grid-template-columns/);
  });
});
