import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SOURCE_ORDER, TABLE_SOURCES } from "./table-source";

it("names each source with one short word, in the filter's order", () => {
  expect(SOURCE_ORDER.map((source) => [source, TABLE_SOURCES[source].word])).toEqual([
    ["upload", "Upload"], ["overture", "Overture"], ["osm", "OpenStreetMap"], ["postgis", "PostGIS"],
    ["url", "URL"], ["operation", "Result"], ["sketch", "Drawn"], ["template", "Template"],
  ]);
});

/* The dots are measured, not judged by eye: in light and dark, in each Color
   of the look, against every ground a source's chip stands on. */

type RGB = [number, number, number];
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const hex = (value: string): RGB => {
  expect(value).toMatch(/^#[0-9a-f]{6}$/);
  return [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16) / 255) as RGB;
};
const luminance = (rgb: RGB) => {
  const [r, g, b] = rgb.map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: RGB, b: RGB) => {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};
/** Oklab, where equal steps look equal. */
const oklab = (rgb: RGB): RGB => {
  const [r, g, b] = rgb.map(linear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const difference = (a: RGB, b: RGB) => {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};

const sheet = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const blocks = [sheet("src/app/globals.css"), sheet("src/app/look.css")].flatMap((css) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => ({
    selectors: head.split(",").map((s) => s.trim()),
    tokens: new Map([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()])),
  })));
/** A token as the page has it: the last of these selectors that sets it. */
const read = (name: string, selectors: string[]): string => {
  for (const selector of [...selectors].reverse()) {
    const found = blocks.filter((b) => b.selectors.includes(selector) && b.tokens.has(name)).at(-1);
    if (found) return found.tokens.get(name)!;
  }
  throw new Error(`${name} is not set`);
};
const over = (rgba: string, ground: RGB): RGB => {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number);
  return ground.map((c, i) => c * (1 - a) + ([r, g, b][i] / 255) * a) as RGB;
};

const looks = ["light", "dark"].flatMap((theme) => ["kelp", "harbor", "heather", "slate"].map((color) => {
  const dark = theme === "dark" ? [':root[data-theme="dark"]'] : [];
  const own = color === "kelp" ? [] : [`:root[data-look-color="${color}"]`, ...(theme === "dark" ? [`:root[data-theme="dark"][data-look-color="${color}"]`] : [])];
  return { name: `${theme}, ${color}`, selectors: [":root", ...dark, ...own] };
}));

describe.each(looks)("the dots in $name", ({ selectors }) => {
  const tones = SOURCE_ORDER.map((source) => {
    const token = TABLE_SOURCES[source].dot.match(/^var\((--[\w-]+)\)$/)![1];
    return [source, hex(read(token, selectors))] as const;
  });
  const ground = (name: string) => hex(read(name, selectors));

  it("stand out from the chip, the filter and the pressed filter", () => {
    const grounds = { chip: ground("--bg-raised"), filter: ground("--bg-panel"), pressed: over(read("--accent-dim", selectors), ground("--bg")) };
    const weak = tones.flatMap(([source, tone]) => Object.entries(grounds)
      .map(([where, g]) => [`${source} on ${where}`, contrast(tone, g)] as const)
      .filter(([, ratio]) => ratio < 3));
    expect(weak).toEqual([]);
  });

  it("can be told apart, each from every other", () => {
    // A step of 0.02 can just be seen side by side; two dots in a list need far more.
    const close = tones.flatMap(([a, x], i) => tones.slice(i + 1)
      .map(([b, y]) => [`${a} and ${b}`, difference(x, y)] as const)
      .filter(([, step]) => step < 0.115));
    expect(close).toEqual([]);
  });
});

it("measures the looks as they are: each has its own ground", () => {
  expect(new Set(looks.map(({ selectors }) => read("--bg-raised", selectors))).size).toBe(looks.length);
});
