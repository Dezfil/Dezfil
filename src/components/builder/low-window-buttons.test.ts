import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * In a low window the builder's buttons break into columns, and what stands
 * beside them at the top left moves over. A reader's map and a template's have
 * their buttons at the right, and a phone has its own arrangement: there the
 * corner stays where it is.
 */
const css = readFileSync(new URL("./MapBuilder.module.css", import.meta.url), "utf8");

it("moves the top left corner over beside the builder's own buttons only", () => {
  const moved = [...css.matchAll(/([^{}]*)\{[^{}]*--stage-stack-left:\s*(\d+)px/g)].filter(([, selector]) => selector.includes("[data-docked]"));
  expect(moved.map(([, selector, left]) => [left, selector.includes(":not([data-docked])")])).toEqual([["90", false], ["134", false], ["90", true]]);
  for (const [, selector] of moved) {
    for (const elsewhere of ["data-map-reader", "data-template-view", "data-builder-phone"]) {
      expect(/:not\(([^)]*)\)/.exec(selector)![1], elsewhere).toContain(`[${elsewhere}]`);
    }
  }
});
