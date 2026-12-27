import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lookChoices } from "@/lib/look";

/**
 * A notice's words against its own fill. The warning and the failure note
 * draw their tone's colour as text on that tone's dim fill; the words must
 * read at 4.5:1 or better wherever the note stands, on a panel and on a
 * page's own ground, in both themes and in every Color. Every value is read
 * from the live stylesheets: which tokens the note draws from its own
 * stylesheet, the tokens' values from the page's root, its dark theme and
 * the Color. The ratios are printed for the record.
 */

type RGBA = [number, number, number, number];
type Theme = "light" | "dark";

const GLOBALS = readFileSync("src/app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const LOOK = readFileSync("src/app/look.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const NOTE = readFileSync("src/components/ui/ErrorNote.module.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declarations of the top-level rule whose selector list is exactly this
 * one, a cascade layer's rule included. */
function block(css: string, selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
  const m = new RegExp(`(?:^|\\}|@layer [\\w-]+\\s*\\{)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  expect(m, `${selector} is not where this check expects it`).not.toBeNull();
  return new Map([...m![1].matchAll(/([\w-]+)\s*:\s*([^;]+);?/g)].map(([, name, value]) => [name, value.trim()]));
}

/** The tokens in force in a theme and a Color: the root's, then the dark
 * theme's and the Color's over them. */
function tokens(theme: Theme, color = "kelp"): Map<string, string> {
  const dark = theme === "dark";
  const own = `[data-look-color="${color}"]`;
  return new Map([
    ...block(GLOBALS, ":root"),
    ...(dark ? block(GLOBALS, ':root[data-theme="dark"],\n[data-view-theme="dark"]') : []),
    ...(color === "kelp" ? [] : block(LOOK, `:root${own}`)),
    ...(color === "kelp" || !dark ? [] : block(LOOK, `:root[data-theme="dark"]${own}`)),
  ]);
}

function colour(value: string, scope: Map<string, string>): RGBA {
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  if (reference) {
    const next = scope.get(reference[1]);
    expect(next, `${reference[1]} is declared`).toBeDefined();
    return colour(next!, scope);
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255).concat(1) as RGBA;
  const rgba = /^rgba?\(([^)]*)\)$/.exec(value);
  if (rgba) {
    const [r, g, b, a = "1"] = rgba[1].split(",").map((part) => part.trim());
    return [Number(r) / 255, Number(g) / 255, Number(b) / 255, Number(a)];
  }
  throw new Error(`${value}: not a colour this reading knows`);
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: RGBA) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a: RGBA, b: RGBA) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** A translucent fill over an opaque ground. */
const over = (top: RGBA, under: RGBA): RGBA =>
  [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as RGBA;

/** What is seen behind the words: the note's fill, one colour or a wash laid
 * over a ground of the note's own, over what the note stands on. */
function seen(background: string, under: RGBA, scope: Map<string, string>): RGBA {
  const washed = /^linear-gradient\((var\(--[\w-]+\)), \1\) (var\(--[\w-]+\))$/.exec(background);
  if (!washed) return over(colour(background, scope), under);
  return over(colour(washed[1], scope), over(colour(washed[2], scope), under));
}

/** The note's words over its fill over a ground, for a tone's rule. */
function ratio(selector: string, scope: Map<string, string>, ground: string): number {
  const rule = block(NOTE, selector);
  const text = colour(rule.get("color")!, scope);
  expect(text[3], `${selector}: the words are opaque`).toBe(1);
  return contrast(text, seen(rule.get("background")!, colour(`var(${ground})`, scope), scope));
}

const TONES = [
  ["the warning note", '.note[data-tone="warn"]'],
  ["the failure note", ".note"],
] as const;

const GROUNDS = [["a panel", "--bg-panel"], ["a page's own ground", "--bg"]] as const;
const COLORS = lookChoices("color");

describe("a notice's words on its own fill", () => {
  it.each(TONES.flatMap(([name, selector]) => GROUNDS.flatMap(([where, ground]) => (["light", "dark"] as const).map((theme) => [name, where, theme, selector, ground] as const))))(
    "%s on %s reads at 4.5:1 or better in every Color (%s theme)",
    (name, where, theme, selector, ground) => {
      const values = COLORS.map((color) => ratio(selector, tokens(theme, color), ground));
      console.log(`${name} on ${where}, ${theme}: ${COLORS.map((color, i) => `${color} ${values[i].toFixed(2)}`).join(", ")}`);
      expect(Math.min(...values)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("reads each tone's fill as its own colour, dimmed", () => {
    for (const theme of ["light", "dark"] as const) {
      const scope = tokens(theme);
      for (const tone of ["warn", "danger"]) {
        const [r, g, b] = colour(`var(--${tone})`, scope);
        const dim = colour(`var(--${tone}-dim)`, scope);
        expect(dim.slice(0, 3), `--${tone}-dim, ${theme}`).toEqual([r, g, b]);
        expect(dim[3], `--${tone}-dim, ${theme}`).toBeLessThan(1);
      }
    }
  });
});
