import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The small layout belongs to a published page alone. The builder and the
 * pictures the server makes of a map (cards, exports) draw the same legend,
 * widget cards and time strip in frames that may be just as small, and must
 * never take a phone's rules: those hang on a mark that only the published
 * page sets, and never on the width of a screen. The builder has a form of its
 * own for a phone, and a mark of its own, which only the builder sets.
 */

const root = fileURLToPath(new URL("../../..", import.meta.url));
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src"], { cwd: root, encoding: "utf8" })
  .split("\n")
  .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\./.test(file));
const text = (file: string) => readFileSync(`${root}/${file}`, "utf8");

describe("the small layout", () => {
  it("is marked by the published page, and by a preview of it, which is that page", () => {
    const marking = files.filter((file) => !file.endsWith(".css") && /data-viewer-small=|dataset\.viewerSmall|Attribute\([^)]*data-viewer-small/.test(text(file)));
    expect(marking).toEqual(["src/components/viewer/PublishedView.tsx"]);
    const drawing = files.filter((file) => file.endsWith(".tsx") && /<PublishedView\b/.test(text(file)));
    expect(drawing.sort()).toEqual(["src/app/v/[token]/page.tsx", "src/components/map-preview/MapPreview.tsx"]);
  });

  it("is not the builder's, which marks its own page", () => {
    const marking = files.filter((file) => !file.endsWith(".css") && /Attribute\("data-builder-phone"/.test(text(file)));
    expect(marking).toEqual(["src/components/builder/phone/use-phone-sheet.ts"]);
    const using = files.filter((file) => file.endsWith(".tsx") && /\busePhoneSheet\(/.test(text(file)));
    expect(using).toEqual(["src/components/builder/MapBuilder.tsx"]);
  });

  it("changes no shared part by the size of the screen", () => {
    const shared = files.filter((file) => /^src\/components\/(map|widgets|viewer)\/.*\.css$/.test(file));
    expect(shared).toContain("src/components/map/LegendPanel.module.css");
    const bySize = shared.filter((file) => /@container\b|@media[^{]*\b(width|height|orientation|aspect-ratio)\b/.test(text(file)));
    expect(bySize).toEqual([]);
  });

  it("is asked for by the published page and by the builder's own shape alone", () => {
    const asking = files.filter((file) => /\b(useSmallScreen|smallShape)\b/.test(text(file)));
    expect(asking).toEqual([
      "src/components/builder/phone/builder-phone.ts",
      "src/components/viewer/PublishedView.tsx",
      "src/components/viewer/small-screen.ts",
    ]);
  });

  it("is an embed's by a rule of the published page, which the builder does not ask", () => {
    const asking = files.filter((file) => /\b(useSmallScreen|viewerShape)\b/.test(text(file)));
    expect(asking).toEqual(["src/components/viewer/PublishedView.tsx", "src/components/viewer/small-screen.ts"]);
  });

  it("shows a reader with a mouse that its card scrolls", () => {
    const css = text("src/components/viewer/small/SmallLayout.module.css");
    const fine = css.match(/@media \(hover: hover\) and \(pointer: fine\) \{\s*\.list \{([^}]*)\}/)?.[1];
    expect(fine).toContain("scrollbar-width: thin");
    expect(text("src/components/viewer/small/SmallCard.tsx")).toMatch(/data-viewer-list data-bar-stays/);
    expect(text("src/app/globals.css")).toMatch(/\[data-bar-stays\] \{\s*scrollbar-color: var\(--border-strong\) transparent/);
  });
});
