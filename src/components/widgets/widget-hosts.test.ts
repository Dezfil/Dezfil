import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* The cards are shared by the builder, the reader, a template's page, the
 * published page, the embed and the server's images. A property read from the
 * host with no fallback is invalid on every host that does not set it, and the
 * whole declaration goes with it: the cards' `right` once became `auto` on
 * published maps, which put them on the left under the title and the zoom
 * buttons. */
const sheet = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const defined = (css: string) => [...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]);

describe("the widget cards' sheets on every host", () => {
  const shared = new Set(
    globSync("src/**/*.css").filter((file) => !file.endsWith(".module.css")).flatMap((file) => defined(sheet(file))),
  );

  it.each(globSync("src/components/widgets/*.module.css"))("%s reads no host's own property without a fallback", (file) => {
    const css = sheet(file), own = new Set(defined(css));
    const bare = [...css.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)].map((match) => match[1]);
    expect([...new Set(bare.filter((name) => !shared.has(name) && !own.has(name)))]).toEqual([]);
  });

  it("stands the cards 16px from the right edge where a host sets nothing", () => {
    const css = sheet("src/components/widgets/Widgets.module.css"), at = css.indexOf(".rail {");
    expect(css.slice(at, css.indexOf("}", at))).toMatch(/right:\s*calc\(16px \+ var\(--stage-stack-right, 0px\)\);/);
  });

  /* The published page draws its credit in the cards' corner. A column as tall
   * as the window ran under it. */
  it("ends the cards above the published page's credit, on the timeline too", () => {
    const viewer = `\n${sheet("src/components/viewer/PublishedView.module.css")}`;
    const px = (selector: string, property: string) => {
      const at = viewer.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThan(-1);
      return Number(new RegExp(`${property}:\\s*(\\d+)px`).exec(viewer.slice(at, viewer.indexOf("}", at)))![1]);
    };
    const rail = sheet("src/components/widgets/Widgets.module.css"), at = rail.indexOf(".rail {");
    expect(rail.slice(at, rail.indexOf("}", at))).toMatch(/max-height:\s*calc\(100% - 16px - var\(--rail-foot, 16px\)\);/);
    const credit = 22;
    expect(px("\n.viewer", "--rail-foot")).toBeGreaterThan(px("\n.cornerBottomRight", "bottom") + credit);
    expect(px(".viewer:has(.timelineDock ~ .cornerBottomRight[data-lift])", "--rail-foot"))
      .toBeGreaterThan(px(".timelineDock ~ .cornerBottomRight[data-lift]", "bottom") + credit);
  });
});
