import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lookChoices } from "@/lib/look";

/**
 * Readability under the Panels looks. Every surface that carries words
 * keeps a fill strong enough that its quiet ink reads at 4.5:1 or better
 * over the strictest data colour below, in each of the four Colors and both
 * themes, at both Contrasts, under Glass, under Liquid at each of its
 * transparency steps and under Paper: computed here
 * from the fills the looks' stylesheets declare and the tones the page
 * declares, the backdrop unblurred, as a person's eye would meet it at the
 * worst spot, in the quiet ink the page's body takes under that look (Liquid
 * steps it toward the ink). The numbers are printed for the record. The red
 * of an error's words, which stand under a field at the same small size, is
 * read the same way.
 *
 * Liquid's fill is clear by choice, so it is not held over a map that runs
 * against the theme: a uniform black area by day (a dark basemap, satellite
 * imagery, the dark end of a grey ramp) or a white one by night. There its
 * text reads at about 3:1 at Clear, less badly at each firmer step, and
 * Glass and Paper keep their panels firm.
 */

type RGBA = [number, number, number, number];
type Theme = "light" | "dark";
type Look = "glass" | "liquid" | "paper";
const LOOKS: Look[] = ["glass", "liquid", "paper"];
type Step = "clear" | "medium" | "firm";
const STEPS: Step[] = ["clear", "medium", "firm"];
type Rule = { selectors: string[]; within: string | null; tokens: Map<string, string> };

/** Every rule of a stylesheet, comments removed, with the at-rule it sits in. */
function rules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  let within: string | null = null;
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "}") { within = null; start = at + 1; continue; }
    if (text[at] !== "{") continue;
    const head = text.slice(start, at).trim().replace(/\s+/g, " ");
    if (head.startsWith("@")) { within = head; start = at + 1; continue; }
    const close = text.indexOf("}", at);
    out.push({
      selectors: head.split(",").map(selector => selector.trim()),
      within,
      tokens: new Map([...text.slice(at + 1, close).matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)].map(([, name, value]) => [name, value.trim().replace(/\s+/g, " ")])),
    });
    at = close;
    start = close + 1;
  }
  return out;
}

const read = (file: string) => readFileSync(file, "utf8");
const GLOBALS = rules(read("src/app/globals.css"));
const LOOK = rules(read("src/app/look.css"));
/** The sheets' rules, which a reading can be given seeded in their place. */
const GLOBAL_RULES = GLOBALS, LOOK_RULES = LOOK;
const LIQUID_CSS = read("src/app/look-liquid.css");
const PAPER_CSS = read("src/app/look-paper.css");

/** Tokens of the top-level rules carrying exactly this selector, in source order. */
const tokensOf = (sheet: Rule[], selector: string) =>
  new Map(sheet.filter(rule => rule.within === null && rule.selectors.includes(selector)).flatMap(rule => [...rule.tokens]));

/** A Color's tones in a theme and at a Contrast, as the page declares them on the root. */
function tones(color: string, theme: Theme, contrast = "standard", GLOBALS = GLOBAL_RULES, LOOK = LOOK_RULES): Map<string, string> {
  const dark = theme === "dark";
  const layers = [tokensOf(GLOBALS, ":root"), dark ? tokensOf(GLOBALS, ':root[data-theme="dark"]') : new Map<string, string>()];
  const own = color === "kelp" ? "" : `[data-look-color="${color}"]`;
  if (own) {
    layers.push(tokensOf(LOOK, `:root${own}`));
    if (dark) layers.push(tokensOf(LOOK, `:root[data-theme="dark"]${own}`));
  }
  if (contrast !== "standard") {
    layers.push(tokensOf(LOOK, `:root${own}[data-look-contrast="${contrast}"]`));
    if (dark) layers.push(tokensOf(LOOK, `:root[data-theme="dark"]${own}[data-look-contrast="${contrast}"]`));
  }
  return new Map(layers.flatMap(layer => [...layer]));
}

/** A look's restated roles on the root at a step, over the shipped block,
 * as the cascade orders them: by day, by night, the step by day, the step by
 * night. Glass is the shipped block itself and restates nothing. */
function restated(look: Look, theme: Theme, step: Step, liquidCss: string, paperCss: string): Map<string, string> {
  if (look === "glass") return new Map();
  const night = theme === "dark" ? '[data-theme="dark"]' : "";
  const key = `[data-look-panels="${look}"]`, stepped = step === "clear" ? "" : `[data-look-transparency="${step}"]`;
  const sheet = rules(look === "liquid" ? liquidCss : paperCss);
  const chain = [`:root${key}`, ...(night ? [`:root${night}${key}`] : []),
    ...(stepped ? [`:root${key}${stepped}`, ...(night ? [`:root${night}${key}${stepped}`] : [])] : [])];
  return new Map(chain.flatMap(selector => [...tokensOf(sheet, selector)]));
}

/* ---- colour arithmetic, as CSS Color 4 and 5 define it ---- */

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const luminance = ([r, g, b]: RGBA) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a: RGBA, b: RGBA) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** One colour over another, source over. */
const over = (top: RGBA, under: RGBA): RGBA => {
  const alpha = top[3] + under[3] * (1 - top[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  const c = [0, 1, 2].map(i => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / alpha);
  return [c[0], c[1], c[2], alpha];
};
const toOklab = ([r, g, b]: RGBA) => {
  const [lr, lg, lb] = [r, g, b].map(linear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromOklab = ([L, A, B]: number[]): [number, number, number] => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return rgb.map(c => Math.min(1, Math.max(0, gamma(c)))) as [number, number, number];
};

/** Split at the commas outside parentheses. */
function args(text: string): string[] {
  const out: string[] = [];
  let depth = 0, current = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) { out.push(current.trim()); current = ""; } else current += char;
  }
  return [...out, current.trim()];
}

/** A colour value as the browser computes it on an element declaring these tokens. */
function colour(value: string, scope: Map<string, string>, depth = 0): RGBA {
  if (depth > 8) throw new Error(`${value} refers too deep`);
  const text = value.trim();
  const reference = /^var\((--[\w-]+)\)$/.exec(text);
  if (reference) {
    const next = scope.get(reference[1]);
    if (next === undefined) throw new Error(`${reference[1]} is not declared`);
    return colour(next, scope, depth + 1);
  }
  if (text === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map(d => d + d).join("") : hex[1];
    return [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16) / 255).concat(1) as RGBA;
  }
  const rgba = /^rgba?\(([^)]*)\)$/.exec(text);
  if (rgba) {
    const [r, g, b, a = "1"] = rgba[1].split(",").map(part => part.trim());
    return [Number(r) / 255, Number(g) / 255, Number(b) / 255, Number(a)];
  }
  const mix = /^color-mix\(in (srgb|oklab), (.*)\)$/.exec(text);
  if (mix) {
    const [first, second] = args(mix[2]).map(part => {
      const share = /^(.*?)\s+(\d+(?:\.\d+)?)%$/.exec(part);
      return share ? { colour: colour(share[1], scope, depth + 1), share: Number(share[2]) } : { colour: colour(part, scope, depth + 1), share: null };
    });
    // The shares: one missing is the rest of 100; a sum under 100 thins the result.
    const p = first.share ?? (second.share === null ? 50 : 100 - second.share), q = second.share ?? 100 - p;
    const sum = p + q, wp = p / sum, wq = q / sum;
    const alpha = first.colour[3] * wp + second.colour[3] * wq;
    const thinned = alpha * Math.min(1, sum / 100);
    if (alpha === 0) return [0, 0, 0, 0];
    if (mix[1] === "srgb") {
      const c = [0, 1, 2].map(i => (first.colour[i] * first.colour[3] * wp + second.colour[i] * second.colour[3] * wq) / alpha);
      return [c[0], c[1], c[2], thinned];
    }
    const a = toOklab(first.colour), b = toOklab(second.colour);
    const lab = a.map((v, i) => (v * first.colour[3] * wp + b[i] * second.colour[3] * wq) / alpha);
    return [...fromOklab(lab), thinned];
  }
  throw new Error(`${text}: not a colour this reading knows`);
}

/* ---- where each surface is read, and with which ink ---- */

/** The strictest backdrops held, unblurred: the darkest class of the vivid
 * palette by day and its brightest by night (not a black or white area, see
 * above); a page's ground and a pattern line on it. */
const CELL: Record<Theme, string> = { light: "#7f3c8d", dark: "#f2b701" };
const LINE = "color-mix(in srgb, var(--fg) 22%, transparent)";
const VEIL: Record<Theme, string> = { light: "color-mix(in srgb, var(--fg) 32%, transparent)", dark: "color-mix(in srgb, #000 45%, transparent)" };

type Backdrop = "cell" | "veil" | "ground" | "inspector";
/** Every surface a role draws that carries words and where it can sit;
 * each is read in the quiet ink the body takes. */
const SURFACES: { role: string; part: string; over: Backdrop[] }[] = [
  { role: "glass-chrome", part: "fill", over: ["cell"] },
  { role: "glass-panel", part: "fill", over: ["cell"] },
  { role: "overlay-panel", part: "fill", over: ["cell"] },
  { role: "overlay-control", part: "fill", over: ["cell"] },
  { role: "map-card", part: "fill", over: ["cell"] },
  { role: "page-card", part: "fill", over: ["ground"] },
  { role: "inner-card", part: "fill", over: ["inspector"] },
  { role: "block", part: "fill", over: ["inspector"] },
  { role: "block", part: "fill-panel", over: ["inspector"] },
  { role: "menu", part: "fill", over: ["cell"] },
  { role: "menu", part: "fill-raised", over: ["cell"] },
  { role: "dialog", part: "fill", over: ["veil"] },
];
const FLOOR = 4.5;
const COLORS = lookChoices("color");
const CONTRASTS = lookChoices("contrast");
/** The steps a look reads at: Liquid's three, Glass's and Paper's one. */
const stepsOf = (look: Look): Step[] => (look === "liquid" ? STEPS : ["clear"]);

type Reading = { look: Look; color: string; theme: Theme; contrast: string; step: Step; surface: string; ratio: number; alpha: number };

/** The map's tooltip, its popup and its failure notice: no field stands there. */
const NO_FIELD = "menu fill-raised";

/** Every reading for the three looks, in the quiet ink or in the red of an
 * error's words; the stylesheets' text can be seeded. */
function readings(liquidCss = LIQUID_CSS, paperCss = PAPER_CSS, globals = GLOBALS, words: "quiet" | "error" = "quiet"): Reading[] {
  const block = globals.find(rule => rule.tokens.has("--surface-menu-shadow"))!.tokens;
  const out: Reading[] = [];
  for (const look of LOOKS) for (const color of COLORS) for (const theme of ["light", "dark"] as Theme[])
  for (const level of CONTRASTS) for (const step of stepsOf(look)) {
    const scope = new Map([...tones(color, theme, level), ...block, ...restated(look, theme, step, liquidCss, paperCss),
      ["--fg-muted-palette", "var(--fg-muted)"], ["--fg-faint-palette", "var(--fg-faint)"]]);
    const at = (value: string) => colour(value, scope);
    const cell = at(CELL[theme]);
    const fill = (role: string, part: string) => at(`var(--surface-${role}-${part})`);
    const backdrops: Record<Backdrop, RGBA[]> = {
      cell: [cell],
      veil: [over(at(VEIL[theme]), cell)],
      ground: [at("var(--bg)"), over(at(LINE), at("var(--bg)"))],
      inspector: [over(fill("glass-panel", "fill"), cell)],
    };
    // The body's quiet ink: as the look's sheet restates it on the body, else the root's.
    const body = look === "glass" ? new Map<string, string>() : tokensOf(rules(look === "liquid" ? liquidCss : paperCss), `:root[data-look-panels="${look}"] body`);
    // Glass and Paper by day at the Standard contrast: the body's darker day ink, made from the palette's.
    const day = look !== "liquid" && theme === "light" && level === "standard";
    const dayInk = tokensOf(GLOBALS, DAY_BODY).get("--fg-muted");
    const ink = at(words === "error" ? "var(--danger-text)" : body.get("--fg-muted") ?? (day && dayInk ? dayInk : "var(--fg-muted)"));
    for (const surface of SURFACES) {
      if (words === "error" && `${surface.role} ${surface.part}` === NO_FIELD) continue;
      const ground = fill(surface.role, surface.part);
      const ratio = Math.min(...surface.over.flatMap(name => backdrops[name]).map(backdrop => contrast(ink, over(ground, backdrop))));
      out.push({ look, color, theme, contrast: level, step, surface: `${surface.role} ${surface.part}`, ratio, alpha: ground[3] });
    }
  }
  return out;
}

const below = (all: Reading[]) => all.filter(reading => reading.ratio < FLOOR)
  .map(reading => `${reading.look} ${reading.color} ${reading.theme} ${reading.contrast} ${reading.step} ${reading.surface}: ${reading.ratio.toFixed(2)}`);

/** Each step's fills as Liquid's design names them: the tint, then the
 * panel share of the roles and of a dialog. */
const SHARES: Record<Theme, Record<Step, [string, number, number]>> = {
  light: { clear: ["#fff 10%", 36, 40], medium: ["#fff 10%", 52, 54], firm: ["#fff 10%", 68, 70] },
  dark: { clear: ["#000 8%", 54, 54], medium: ["#000 10%", 62, 64], firm: ["#000 10%", 74, 76] },
};
/** The sheet with one step's fills some points thinner. */
const thinner = (theme: Theme, step: Step, points: number) => {
  const [tint, body, dialog] = SHARES[theme][step];
  return [...new Set([body, dialog])].reduce((css, share) =>
    css.replaceAll(`${tint}, var(--bg-panel) ${share}%)`, `${tint}, var(--bg-panel) ${share - points}%)`), LIQUID_CSS);
};
/** The sheet with one step's quiet inks left at the Color's own grey. */
const unstepped = (theme: Theme, step: Step) => {
  const root = `:root${theme === "dark" ? '[data-theme="dark"]' : ""}[data-look-panels="liquid"]${step === "clear" ? "" : `[data-look-transparency="${step}"]`} {`;
  const at = LIQUID_CSS.indexOf(`\n${root}\n  --liquid-fg-muted: `);
  const end = LIQUID_CSS.indexOf("}", at);
  return `${LIQUID_CSS.slice(0, at)}\n${root}\n  --liquid-fg-muted: var(--fg-muted);\n  --liquid-fg-faint: var(--fg-faint);\n${LIQUID_CSS.slice(end)}`;
};

describe("readability under the Panels looks", () => {
  it("reads the quiet ink at 4.5:1 or better over the strictest place, in every Color, theme and Contrast, under Glass, under Liquid at each step and under Paper", () => {
    const all = readings();
    expect(all).toHaveLength(COLORS.length * 2 * CONTRASTS.length * (STEPS.length + 2) * SURFACES.length);
    // The record: one line per look, Color, theme, Contrast and step, the surfaces' ratios in order.
    const lines = ["look    color    theme  contrast step   " + SURFACES.map(surface => `${surface.role} ${surface.part}`).join(" | ")];
    for (const look of LOOKS) for (const color of COLORS) for (const theme of ["light", "dark"])
    for (const contrast of CONTRASTS) for (const step of stepsOf(look)) {
      const row = all.filter(reading => reading.look === look && reading.color === color && reading.theme === theme
        && reading.contrast === contrast && reading.step === step);
      lines.push(`${look.padEnd(7)} ${color.padEnd(8)} ${theme.padEnd(6)} ${contrast.padEnd(8)} ${step.padEnd(6)} ${row.map(reading => reading.ratio.toFixed(2)).join(" | ")}`);
    }
    console.log(lines.join("\n"));
    expect(below(all)).toEqual([]);
  });

  it("reads Kelp's numbers as the design measured them, at each step", () => {
    const kelp = (theme: Theme, step: Step, surface: string) =>
      Number(readings().find(reading => reading.look === "liquid" && reading.color === "kelp" && reading.theme === theme
        && reading.contrast === "standard" && reading.step === step && reading.surface === surface)!.ratio.toFixed(2));
    // The one clear fill read in the stepped quiet ink: on the chrome and the read panels over a cell, a page card over
    // a line, an inner card and a block over the inspector, a dialog (a touch firmer) over the veil.
    const surfaces = ["glass-chrome fill", "glass-panel fill", "page-card fill", "inner-card fill", "block fill", "dialog fill"];
    const measured: Record<Theme, Record<Step, number[]>> = {
      light: { clear: [4.56, 4.56, 8.84, 7.29, 7.29, 4.61], medium: [4.69, 4.69, 7.26, 7.05, 7.05, 4.66], firm: [4.69, 4.69, 5.95, 6.17, 6.17, 4.75] },
      dark: { clear: [4.94, 4.94, 10.08, 9.22, 9.22, 8.2], medium: [4.77, 4.77, 7.79, 7.77, 7.77, 6.95], firm: [5.47, 5.47, 6.93, 7.14, 7.14, 6.62] },
    };
    for (const theme of ["light", "dark"] as Theme[]) for (const step of STEPS) {
      expect(surfaces.map(surface => kelp(theme, step, surface)), `${theme} ${step}`).toEqual(measured[theme][step]);
    }
  });

  it("reads every ground under Glass as its glass, never solid", () => {
    // The panel tone or the raised tone at 93 %, on every surface that carries words.
    const glass = readings().filter(reading => reading.look === "glass");
    expect(glass.length).toBe(COLORS.length * 2 * CONTRASTS.length * SURFACES.length);
    for (const reading of glass) expect(reading.alpha, `${reading.color} ${reading.theme} ${reading.surface}`).toBeCloseTo(0.93, 9);
  });

  it("fails on Glass's fill thinned to Liquid's clear share", () => {
    const thin = rules(read("src/app/globals.css").replace("--fill-glass: color-mix(in srgb, var(--bg-panel) 93%, transparent);",
      "--fill-glass: color-mix(in srgb, var(--bg-panel) 36%, transparent);"));
    expect(below(readings(LIQUID_CSS, PAPER_CSS, thin)).some(line => line.startsWith("glass kelp light standard clear glass-panel fill"))).toBe(true);
  });

  it("finds every fill Paper declares opaque, and every fill Liquid declares on request", () => {
    expect(readings().filter(reading => reading.look === "paper" && reading.alpha < 1).map(reading => reading.surface)).toEqual([]);
    const request = rules(LIQUID_CSS).filter(rule => rule.within !== null);
    expect(request.length).toBeGreaterThan(0);
    for (const color of COLORS) for (const theme of ["light", "dark"] as Theme[]) {
      const scope = tones(color, theme);
      for (const rule of request.filter(rule => rule.selectors.some(selector => selector.includes('[data-theme="dark"]') === (theme === "dark")))) {
        for (const [token, value] of rule.tokens) expect(colour(value, scope)[3], `${color} ${theme} ${token}`).toBeCloseTo(1, 9);
      }
    }
  });

  it("fails on a step 6 points thinner by day or by night, and on its quiet ink left unstepped", () => {
    const fails = (css: string, theme: Theme, step: Step) =>
      below(readings(css)).some(line => line.startsWith(`liquid kelp ${theme} standard ${step} glass-panel fill`));
    for (const theme of ["light", "dark"] as Theme[]) for (const step of STEPS) {
      if (theme === "dark" && step === "firm") continue;
      expect(thinner(theme, step, 6)).not.toBe(LIQUID_CSS);
      expect(fails(thinner(theme, step, 6), theme, step), `${theme} ${step} thinner`).toBe(true);
      expect(unstepped(theme, step)).not.toBe(LIQUID_CSS);
      expect(fails(unstepped(theme, step), theme, step), `${theme} ${step} unstepped`).toBe(true);
    }
    // Firm by night keeps the Color's own grey and holds with room to spare: six points thinner it still reads,
    // twelve thinner (Medium's fill) it does not.
    expect(fails(thinner("dark", "firm", 6), "dark", "firm")).toBe(false);
    expect(fails(thinner("dark", "firm", 12), "dark", "firm")).toBe(true);
    const unpicked = LIQUID_CSS.replace("--fg-muted: var(--liquid-fg-muted);", "");
    expect(unpicked).not.toBe(LIQUID_CSS);
    expect(fails(unpicked, "light", "clear")).toBe(true);
    const paperThin = PAPER_CSS.replace("--surface-overlay-panel-fill: color-mix(in oklab, var(--bg-panel) 96%, var(--bg));",
      "--surface-overlay-panel-fill: color-mix(in srgb, var(--bg-panel) 30%, transparent);");
    expect(paperThin).not.toBe(PAPER_CSS);
    expect(below(readings(LIQUID_CSS, paperThin)).some(line => line.startsWith("paper kelp light standard clear overlay-panel fill"))).toBe(true);
  });
});

/** The sheet with the red of an error's words stepped otherwise at one step. */
const redAt = (theme: Theme, step: Step, value: string) => {
  const at = LIQUID_CSS.indexOf(`\n:root${theme === "dark" ? '[data-theme="dark"]' : ""}[data-look-panels="liquid"]${step === "clear" ? "" : `[data-look-transparency="${step}"]`} {\n  --liquid-fg-muted: `);
  const line = LIQUID_CSS.indexOf("  --danger-text: ", at), end = LIQUID_CSS.indexOf("\n", line);
  return `${LIQUID_CSS.slice(0, line)}  --danger-text: ${value};${LIQUID_CSS.slice(end)}`;
};
const plainRed = (theme: Theme, step: Step) => redAt(theme, step, "var(--danger)");
/** How far the words step toward the ink, as the sheet states it. */
const RED_SHARE: Record<Theme, Record<Step, number>> = { light: { clear: 80, medium: 50, firm: 20 }, dark: { clear: 70, medium: 35, firm: 5 } };
const errors = (liquidCss = LIQUID_CSS) => readings(liquidCss, PAPER_CSS, GLOBALS, "error");
const lowest = (all: Reading[], theme: Theme, step: Step) => Math.min(...all.filter(reading => reading.look === "liquid"
  && reading.color === "kelp" && reading.contrast === "standard" && reading.theme === theme && reading.step === step).map(reading => reading.ratio));

describe("the red of an error's words", () => {
  it("reads at 4.5:1 or better wherever a field can stand, in every Color, theme and Contrast, under each look", () => {
    const all = errors();
    expect(all).toHaveLength(COLORS.length * 2 * CONTRASTS.length * (STEPS.length + 2) * (SURFACES.length - 1));
    console.log(LOOKS.flatMap(look => (["light", "dark"] as Theme[]).flatMap(theme => stepsOf(look).map(step => {
      const row = all.filter(reading => reading.look === look && reading.theme === theme && reading.step === step);
      const least = row.reduce((a, b) => (b.ratio < a.ratio ? b : a));
      return `${look.padEnd(7)} ${theme.padEnd(6)} ${step.padEnd(6)} least ${least.ratio.toFixed(2)} (${least.color} ${least.contrast} ${least.surface})`;
    }))).join("\n"));
    expect(below(all)).toEqual([]);
  });

  it("fails with Liquid's step taken out, at Clear by day furthest", () => {
    for (const theme of ["light", "dark"] as Theme[]) for (const step of STEPS) {
      const plain = plainRed(theme, step);
      expect(plain).not.toBe(LIQUID_CSS);
      expect(lowest(errors(), theme, step), `${theme} ${step}`).toBeGreaterThanOrEqual(FLOOR);
      if (theme === "dark" && step === "firm") continue; // the plain red holds there in Kelp; another Color needs the step
      expect(lowest(errors(plain), theme, step), `${theme} ${step} plain`).toBeLessThan(FLOOR);
    }
    expect(below(errors(plainRed("dark", "firm"))).length).toBeGreaterThan(0);
    expect(lowest(errors(plainRed("light", "clear")), "light", "clear")).toBeCloseTo(2.06, 2);
  });

  it("steps no further than it must: five points less would not read", () => {
    for (const theme of ["light", "dark"] as Theme[]) for (const step of STEPS) {
      // Chosen when a dialog stood over a lighter veil at night; the words keep their colour everywhere else.
      if (theme === "dark" && step === "clear") continue;
      const less = redAt(theme, step, `color-mix(in srgb, var(--fg) ${RED_SHARE[theme][step] - 5}%, var(--danger))`);
      expect(less).not.toBe(LIQUID_CSS);
      expect(below(errors(less)).length, `${theme} ${step}`).toBeGreaterThan(0);
    }
  });
});

/* ---- the quiet inks by day ---- */

/** The body takes the day inks; the dark theme and More contrast hand the palette's back; Liquid's own body rule wins. */
const DAY_BODY = "body";
const PALETTE_BACK = [':root[data-theme="dark"] body', ':root[data-look-contrast="more"] body'];
const PUBLISHED_DAY = '[data-published-view][data-view-theme="light"]';
const PALETTE_INKS: [string, string][] = [["--fg-muted", "var(--fg-muted-palette)"], ["--fg-faint", "var(--fg-faint-palette)"]];
/** The day inks on the panel tone: the quiet one about 7:1, the faint one about 3.5:1. */
const QUIET_BOUNDS: [number, number] = [6.8, 7.3];
const FAINT_BOUNDS: [number, number] = [3.4, 3.7];
const within = (ratio: number, [low, high]: [number, number]) => ratio >= low && ratio <= high;
/** Exactly these tokens, on a top-level rule with exactly these selectors. */
function ruleProblems(sheet: Rule[], selectors: string[], tokens: [string, string][], what: string): string[] {
  const found = sheet.filter(rule => rule.within === null && rule.selectors.join(", ") === selectors.join(", ")
    && tokens.some(([token]) => rule.tokens.has(token)));
  if (found.length !== 1) return [`${what}: expected one rule on ${selectors.join(", ")}, found ${found.length}`];
  const want = new Map(tokens), have = found[0].tokens;
  return [
    ...[...want].filter(([token, value]) => have.get(token) !== value).map(([token, value]) => `${what}: ${token} is ${have.get(token) ?? "missing"}, not ${value}`),
    ...[...have.keys()].filter(token => !want.has(token)).map(token => `${what}: declares ${token}`),
  ];
}

/** The body's day inks as declared, read over a Color's tones by day at the Standard contrast. */
const DAY_INKS: [string, string][] = [
  ["--fg-muted", "color-mix(in srgb, var(--fg) 30%, var(--fg-muted-palette))"],
  ["--fg-faint", "color-mix(in srgb, var(--fg) 18%, var(--fg-faint-palette))"],
];

/** What is wrong with the day inks and where they are taken; empty when they hold. The shipped tokens can be seeded. */
function dayInkProblems(globals = GLOBALS, lines: string[] = []): string[] {
  const problems: string[] = [];
  const body = tokensOf(globals, DAY_BODY);
  for (const color of COLORS) {
    const root = tones(color, "light", "standard", globals);
    const scope = new Map([...root, ["--fg-muted-palette", root.get("--fg-muted")!], ["--fg-faint-palette", root.get("--fg-faint")!]]);
    const at = (value: string) => colour(value, scope);
    const [panel, palette, paletteFaint] = ["var(--bg-panel)", "var(--fg-muted)", "var(--fg-faint)"].map(at);
    if (!body.has("--fg-muted") || !body.has("--fg-faint")) { problems.push(`${color}: the body takes no day inks`); continue; }
    const [quiet, faint] = [at(body.get("--fg-muted")!), at(body.get("--fg-faint")!)];
    const more = colour("var(--fg-muted)", tones(color, "light", "more", globals));
    const [q, f, m] = [quiet, faint, more].map(ink => contrast(ink, panel));
    lines.push(`${color.padEnd(8)} quiet ${q.toFixed(2)} (palette ${contrast(palette, panel).toFixed(2)}), faint ${f.toFixed(2)} (palette ${contrast(paletteFaint, panel).toFixed(2)}), More contrast ${m.toFixed(2)}`);
    if (!within(q, QUIET_BOUNDS)) problems.push(`${color} quiet ${q.toFixed(2)}, outside ${QUIET_BOUNDS.join(" to ")}`);
    if (!within(f, FAINT_BOUNDS)) problems.push(`${color} faint ${f.toFixed(2)}, outside ${FAINT_BOUNDS.join(" to ")}`);
    if (!(luminance(faint) > luminance(quiet))) problems.push(`${color}: the faint ink is not lighter than the quiet one`);
    if (!(m >= q + 1.5)) problems.push(`${color}: More contrast ${m.toFixed(2)} is not clearly stronger than ${q.toFixed(2)}`);
  }
  const block = globals.find(rule => rule.tokens.has("--surface-menu-shadow"))!;
  problems.push(
    ...ruleProblems(globals, [DAY_BODY], DAY_INKS, "the body by day"),
    ...ruleProblems(globals, block.selectors, [["--fg-muted-palette", "var(--fg-muted)"], ["--fg-faint-palette", "var(--fg-faint)"]], "the palette's inks"),
    ...ruleProblems(globals, PALETTE_BACK, PALETTE_INKS, "the dark theme and More contrast"),
    ...ruleProblems(globals, [PUBLISHED_DAY], PALETTE_INKS, "a published page by day"),
  );
  return problems;
}

/** Every stylesheet under a folder. */
function stylesheets(dir: string): string[] {
  return readdirSync(dir).flatMap(entry => {
    const file = `${dir}/${entry}`;
    return statSync(file).isDirectory() ? stylesheets(file) : file.endsWith(".css") ? [file] : [];
  });
}
/** Every line, border, outline or stroke drawn in the body's quiet inks rather than the palette's. */
function linesInBodyInks(sheets: Record<string, string>): string[] {
  return Object.entries(sheets).flatMap(([file, css]) => [...css.replace(/\/\*[\s\S]*?\*\//g, "")
    .matchAll(/(?:^|[;{\s])((?:border|outline|column-rule)[\w-]*|stroke)\s*:\s*([^;}]*)/g)]
    .filter(([, , value]) => /var\(--fg-(muted|faint)\)/.test(value)).map(([, property, value]) => `${file}: ${property}: ${value.trim()}`));
}

describe("the quiet inks by day", () => {
  it("hold each Color's quiet and faint inks at about 7:1 and 3.5:1 on the panel tone, the faint lighter, More contrast clearly stronger", () => {
    const lines: string[] = [];
    expect(dayInkProblems(GLOBALS, lines)).toEqual([]);
    console.log(lines.join("\n"));
  });

  it("fail on an ink left at the palette's value or barely darkened", () => {
    const css = read("src/app/globals.css");
    const left = css.replace("--fg-muted: color-mix(in srgb, var(--fg) 30%, var(--fg-muted-palette));", "--fg-muted: var(--fg-muted-palette);");
    expect(left).not.toBe(css);
    expect(dayInkProblems(rules(left))).toContain("kelp quiet 5.29, outside 6.8 to 7.3");
    const barely = css.replace("var(--fg) 18%, var(--fg-faint-palette)", "var(--fg) 6%, var(--fg-faint-palette)");
    expect(barely).not.toBe(css);
    expect(dayInkProblems(rules(barely)).join("\n")).toMatch(/harbor faint 2\.\d\d, outside 3\.4 to 3\.7/);
  });

  it("are taken by the body under Glass and Paper by day at the Standard contrast alone, and a published page keeps the palette's", () => {
    const css = read("src/app/globals.css");
    const back = css.replace(':root[data-theme="dark"] body,\n:root[data-look-contrast="more"] body {', ".nowhere {");
    expect(back).not.toBe(css);
    expect(dayInkProblems(rules(back))).toContain(`the dark theme and More contrast: expected one rule on ${PALETTE_BACK.join(", ")}, found 0`);
    const unkept = css.replace(`${PUBLISHED_DAY} {\n  --fg-muted: var(--fg-muted-palette);\n`, `${PUBLISHED_DAY} {\n`);
    expect(unkept).not.toBe(css);
    expect(dayInkProblems(rules(unkept))).toContain("a published page by day: --fg-muted is missing, not var(--fg-muted-palette)");
    // Liquid's body rule, in a sheet the document loads after the shipped tokens, outweighs the plain body rule.
    expect(rules(LIQUID_CSS).some(rule => rule.selectors.includes(':root[data-look-panels="liquid"] body')
      && rule.tokens.get("--fg-muted") === "var(--liquid-fg-muted)")).toBe(true);
  });

  it("leave every line drawn in a quiet ink on the palette's ink", () => {
    const sheets = Object.fromEntries(stylesheets("src").map(file => [file, read(file)]));
    expect(linesInBodyInks(sheets)).toEqual([]);
    const seeded = { "x.module.css": ".a { border: 1px solid var(--fg-faint); }\n.b { stroke: var(--fg-muted-palette); }" };
    expect(linesInBodyInks(seeded)).toEqual(["x.module.css: border: 1px solid var(--fg-faint)"]);
  });
});
