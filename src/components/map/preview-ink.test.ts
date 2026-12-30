import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CATEGORICAL, paletteByName } from "@/lib/style/palettes";
import { cssBlocks } from "../testing/css-rules";
import { DATA_INK, previewInk } from "./preview-ink";

/**
 * The shapes of the data have the colour of data, never the interface's: the
 * first of the colours that come with Dezfil, the same by day and by night,
 * whatever colour the person chose for the app.
 */
afterEach(() => vi.unstubAllGlobals());
const host = {} as Element;
function computed(tokens: Record<string, string>) {
  vi.stubGlobal("window", { getComputedStyle: () => ({ getPropertyValue: (name: string) => tokens[name] ?? "" }) });
}
const FIRST = paletteByName(DEFAULT_CATEGORICAL, "categorical")!.colors[0].toLowerCase();

describe("the colour of data", () => {
  it("is one token, and the first of the colours that come with Dezfil for data", () => {
    const set = ["globals", "look", "look-liquid", "look-paper"].flatMap((sheet) =>
      cssBlocks(readFileSync(`src/app/${sheet}.css`, "utf8"))
        .flatMap(({ selector, body }) => [...body.matchAll(/--data-1:\s*([^;]+)/g)].map(([, value]) => [selector, value.trim()])));
    // Declared once, for both themes: no theme, Color or Panels gives another.
    expect(set).toEqual([[":root", FIRST]]);
    expect(DATA_INK).toBe(FIRST);
  });

  it("is what a preview draws in, not the accent beside it", () => {
    computed({ "--data-1": " #12939a", "--accent": "#2b62a6" });
    expect(previewInk(host)).toBe("#12939a");
  });

  it("stands before anything has computed", () => {
    computed({ "--accent": "#2b62a6" });
    expect(previewInk(host)).toBe(FIRST);
    expect(previewInk(null)).toBe(FIRST);
  });

  it("is the only ink the preview map and a table's small picture write", () => {
    const drawing = readFileSync("src/components/map/preview-shapes.ts", "utf8");
    expect(drawing).toMatch(/previewInk\(/);
    expect(drawing).not.toMatch(/#0d7d5c|#45c58f|#12939a/i);
    for (const page of ["src/components/map/FeaturePreviewMap.tsx", "src/app/render/table/[id]/TablePictureView.tsx"]) {
      const source = readFileSync(page, "utf8");
      expect(source).toMatch(/addPreviewShapes\(/);
      expect(source).not.toMatch(/-color"|#0d7d5c|#45c58f|#12939a/i);
    }
  });

  it("colours the drawn shapes on a card, and both cards of that setting's picture", () => {
    const motif = readFileSync("src/components/gallery-icons.tsx", "utf8").split("export function DataMotif")[1];
    expect(motif).toContain('color: "var(--data-1)"');
    expect(motif).not.toContain("--accent");
    const pictures = cssBlocks(readFileSync("src/components/settings/LookPictures.module.css", "utf8"));
    for (const selector of [".dcArea", ".dcPoint"]) {
      const body = pictures.find((block) => block.selector === selector)!.body;
      expect(body, selector).toMatch(/fill:\s*var\(--data-1\)/);
      expect(body, selector).not.toContain("--accent");
    }
  });
});
