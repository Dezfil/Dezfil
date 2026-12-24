import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The small layout belongs to a published page alone. The builder and the
 * pictures the server makes of a map (cards, exports) draw the same legend,
 * widget cards and time strip in frames that may be just as small, and must
 * never take a phone's rules: those hang on a mark that only the published
 * page sets, and never on the width of a screen.
 */

const root = fileURLToPath(new URL("../../..", import.meta.url));
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\./.test(file));
const text = (file: string) => readFileSync(`${root}/${file}`, "utf8");

describe("the small layout", () => {
  it("is marked by the published page and by nothing else", () => {
    const marking = files.filter((file) => !file.endsWith(".css") && /data-viewer-small=|dataset\.viewerSmall|Attribute\([^)]*data-viewer-small/.test(text(file)));
    expect(marking).toEqual(["src/components/viewer/PublishedView.tsx"]);
    const drawing = files.filter((file) => file.endsWith(".tsx") && /<PublishedView\b/.test(text(file)));
    expect(drawing).toEqual(["src/app/v/[token]/page.tsx"]);
  });

  it("changes no shared part by the size of the screen", () => {
    const shared = files.filter((file) => /^src\/components\/(map|widgets|viewer)\/.*\.css$/.test(file));
    expect(shared).toContain("src/components/map/LegendPanel.module.css");
    const bySize = shared.filter((file) => /@container\b|@media[^{]*\b(width|height|orientation|aspect-ratio)\b/.test(text(file)));
    expect(bySize).toEqual([]);
  });

  it("is asked for by the published page's own code alone", () => {
    const asking = files.filter((file) => /\b(useSmallScreen|smallShape)\b/.test(text(file)));
    expect(asking).toEqual(["src/components/viewer/PublishedView.tsx", "src/components/viewer/small-screen.ts"]);
  });
});
