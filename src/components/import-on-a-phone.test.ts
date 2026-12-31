import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cssBlocks } from "./testing/css-rules";

/**
 * What the two import windows say of a phone's width: 375 px cannot hold the
 * sources, a map and a form beside each other. What is drawn is a browser's
 * to show; here only that no column keeps its fixed width.
 */
function onAPhone(file: string, width = 700): Record<string, string> {
  const css = readFileSync(file, "utf8");
  const start = css.indexOf("{", css.lastIndexOf(`@media (max-width: ${width}px)`)) + 1;
  let depth = 1, end = start;
  for (; depth > 0; end += 1) depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0;
  return Object.fromEntries(cssBlocks(css.slice(start, end - 1)).map(({ selector, body }) => [selector, body.replace(/\s+/g, " ").trim()]));
}
/** The classes of a stylesheet that are a fixed number of pixels wide in a row. */
const fixed = (file: string) => cssBlocks(readFileSync(file, "utf8")).filter(({ selector, body }) => /^\.(nav|ctrl)$/.test(selector) && /\bwidth: \d{3}px/.test(body)).map(({ selector }) => selector);

describe("on a phone", () => {
  it.each([
    ["src/components/AddDataDialog.module.css", 759, "grid-template-columns: repeat(2, minmax(0, 1fr))"],
    ["src/components/builder/add-layer/AddLayerCatalog.module.css", 700, "overflow-x: auto"],
  ])("%s puts the sources over the pane", (file, width, reach) => {
    expect(fixed(file)).toEqual([".nav"]);
    const rules = onAPhone(file, width);
    expect(rules[".dialog"]).toContain("flex-direction: column");
    expect(rules[".nav"]).toContain("width: auto");
    expect(rules[".nav"], "every source can be reached").toContain(reach);
  });

  it.each(["src/components/OverturePane.module.css", "src/components/OsmPane.module.css"])("%s puts the map over the form", (file) => {
    expect(fixed(file)).toEqual([".ctrl"]);
    const rules = onAPhone(file);
    expect(rules[".split"]).toContain("flex-direction: column");
    expect(rules[".mapside"], "a map without a height is none").toMatch(/height: \d{3}px/);
    expect(rules[".ctrl"]).toContain("width: auto");
    expect(rules[".importBar"], "the buttons stay in reach").toContain("position: sticky");
  });
});
