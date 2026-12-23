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
});
