import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The Side menu pick in the stylesheets. Always open stands the rail at
 * its open width beside the page, so every site that places content
 * beside the rail moves right by the same shift, and the stage's left edge
 * takes it in its one expression; Icons only and Always open never expand
 * the rail on keyboard focus. The rectangles themselves are the browser
 * round's; what is held here is that no site is left behind.
 */

type Rule = { selector: string; body: string };
function rules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
    selectors.split(",").map(selector => ({ selector: selector.trim().replace(/\s+/g, " "), body })));
}
const read = (file: string) => rules(readFileSync(file, "utf8"));

/** Every flat rule of a stylesheet, parsed once, with the at-rule it sits
 * in (`@media (...)`), or null at the top level. */
function scopedRules(css: string): (Rule & { within: string | null })[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: (Rule & { within: string | null })[] = [];
  const within: string[] = [];
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    if (text[at] === "}") { within.pop(); start = at + 1; continue; }
    if (text[at] !== "{") continue;
    const head = text.slice(start, at).trim().replace(/\s+/g, " ");
    if (head.startsWith("@")) { within.push(head); start = at + 1; continue; }
    const close = text.indexOf("}", at);
    const body = text.slice(at + 1, close);
    for (const selector of head.split(",")) out.push({ selector: selector.trim(), body, within: within.at(-1) ?? null });
    at = close;
    start = close + 1;
  }
  return out;
}
const declaration = (body: string, property: string) =>
  body.match(new RegExp(`(?:^|[;\\s])${property.replace(/[-]/g, "\\-")}\\s*:\\s*([^;]+)`))?.[1].trim();
const px = (value: string | undefined) => Number(/^(\d+)px$/.exec(value ?? "")?.[1]);

const LAYOUT = "src/app/(workspace)/layout.module.css";
/** A window with room for the open rail and a page beside it. */
const BESIDE = "@media (min-width: 760px)";
const SHIFT = "var(--rail-shift)";

/** Every site that places content beside the rail, and the property that does it. */
const SITES: [file: string, selector: string, property: string][] = [
  [LAYOUT, ".accountError", "left"],
  ["src/components/builder/MapBuilder.module.css", ".rail", "left"],
  ["src/components/builder/MapBuilder.module.css", ":global(body)", "--stage-left"],
  ["src/components/builder/drawer/RecipeDrawer.module.css", ".drawer", "left"],
  ["src/components/reader/MapReader.module.css", ".states", "width"],
  ["src/components/sql/SqlConsole.module.css", ".pane", "left"],
  ["src/components/sql/SqlConsole.module.css", ".vsplit", "left"],
  ["src/components/sql/SqlConsole.module.css", ".work", "left"],
  ["src/components/workflow-canvas/WorkflowCanvas.module.css", '.host[data-view="full"]', "--canvas-overlay-left"],
  ["src/components/workflow-canvas/WorkflowCanvas.module.css", '.host[data-view="framed"]', "inset"],
  ["src/components/workflow-canvas/WorkflowCanvas.module.css", ".pane", "left"],
  ["src/components/workflow-canvas/ResultsBand.module.css", '[data-workflow-canvas][data-view="full"] .column', "left"],
];

function sheets(dir: string): string[] {
  return readdirSync(dir).flatMap(entry => {
    const file = path.join(dir, entry);
    if (statSync(file).isDirectory()) return sheets(file);
    return file.endsWith(".module.css") ? [file.split(path.sep).join("/")] : [];
  });
}

describe("the row under the pointer", () => {
  it.each([
    [LAYOUT, ".railLink:hover", ".railLink[data-active]"],
    ["src/components/settings/SettingsFrame.module.css", ".item:hover", '.item[aria-current="page"]'],
  ])("%s: is grey, and the one of the open page keeps the accent under it", (file, hover, open) => {
    const sheet = read(file);
    const ground = (selector: string) => {
      const at = sheet.findIndex(rule => rule.selector === selector);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return { at, value: declaration(sheet[at].body, "background") };
    };
    expect(ground(hover).value).toBe("var(--bg-hover)");
    expect(ground(open).value).toBe("var(--accent-dim)");
    // Of the same weight, so the later one wins while the pointer rests on it.
    expect(ground(open).at).toBeGreaterThan(ground(hover).at);
  });
});

describe("the Side menu pick in the stylesheets", () => {
  it("shifts by the open rail's width less the collapsed one, zero by default", () => {
    const layout = read(LAYOUT);
    const collapsed = px(declaration(layout.find(rule => rule.selector === ".rail" && /width/.test(rule.body))!.body, "width"));
    const open = px(declaration(layout.find(rule => rule.selector === ".rail[data-expanded]")!.body, "width"));
    expect(collapsed).toBe(54);
    expect(open).toBe(210);
    const always = scopedRules(readFileSync("src/app/look.css", "utf8")).filter(rule => rule.selector === ':root[data-look-rail="open"]');
    expect(always.map(rule => [rule.within, px(declaration(rule.body, "--rail-shift"))])).toEqual([[BESIDE, open - collapsed]]);
    const globals = read("src/app/globals.css").find(rule => rule.selector === ":root")!;
    expect(declaration(globals.body, "--rail-shift")).toBe("0px");
    // Always open is the open width, not the overlay: the glass and its float shadow stay.
    const standing = layout.find(rule => rule.selector === ':global(:root[data-look-rail="open"]) .rail')!;
    expect(px(declaration(standing.body, "width"))).toBe(open);
    expect(declaration(standing.body, "background")).toBeUndefined();
    expect(declaration(standing.body, "box-shadow")).toBeUndefined();
  });

  it("stands open only in a window with room for a page beside it", () => {
    const layout = scopedRules(readFileSync(LAYOUT, "utf8"));
    const ALWAYS = ':global(:root[data-look-rail="open"])';
    const standing = layout.filter(rule => rule.selector.startsWith(ALWAYS));
    expect(standing.filter(rule => rule.within === BESIDE).map(rule => rule.selector.slice(ALWAYS.length + 1)).sort()).toEqual([".accountOut", ".rail", ".railLabel"]);
    // Narrower, it has only what a shut rail has: Sign out in a row of its own for a finger.
    const shut = standing.filter(rule => rule.within !== BESIDE);
    expect(new Set(shut.map(rule => rule.within))).toEqual(new Set(["@media (hover: none) and (max-width: 759px)"]));
    const TOUCH = "@media (hover: none)", CLOSED = ':global(:root:not([data-look-rail="open"]))';
    for (const rule of shut) {
      const same = layout.find(other => other.within === TOUCH && other.selector === rule.selector.replace(ALWAYS, CLOSED));
      expect(rule.body.replace(/\s+/g, " "), rule.selector).toBe(same?.body.replace(/\s+/g, " "));
    }
  });

  it("moves every site that places content beside the rail by the shift", () => {
    for (const [file, selector, property] of SITES) {
      const found = read(file).filter(rule => rule.selector === selector && declaration(rule.body, property) !== undefined);
      expect(found.length, `${file} ${selector} ${property}`).toBe(1);
      expect(declaration(found[0].body, property), `${file} ${selector} ${property}`).toContain(SHIFT);
    }
    // The content's left margin in both breakpoints: the narrow one adds the
    // shift, the centred one takes the larger of the rail's clearance and its
    // centring margin.
    const main = read(LAYOUT).filter(rule => rule.selector === ".main" && /margin/.test(rule.body));
    expect(main).toHaveLength(2);
    for (const rule of main) expect(rule.body, rule.body).toContain(SHIFT);
    expect(main.some(rule => /max\(\s*calc\([^)]*var\(--rail-shift\)\)\s*,\s*calc\(\(100% - /.test(rule.body))).toBe(true);
  });

  it("leaves no rail clearance written as a bare literal anywhere else", () => {
    const bare = sheets("src").flatMap(file => rules(readFileSync(file, "utf8"))
      .flatMap(rule => [...rule.body.matchAll(/([\w-]+)\s*:\s*([^;]*\b82px\b[^;]*)/g)]
        .filter(([, property, value]) => property !== "--stage-left-base" && !value.includes(SHIFT))
        .map(([, property, value]) => `${file} ${rule.selector} ${property}: ${value.trim()}`)));
    expect(bare).toEqual([]);
  });

  it("keeps every row inside the rail on a window 600 pixels high, and scrolls on a lower one", () => {
    const layout = scopedRules(readFileSync(LAYOUT, "utf8"));
    const globals = read("src/app/globals.css").find(rule => rule.selector === ":root")!.body;
    const gutter = px(declaration(globals, "--gutter")), control = px(declaration(globals, "--control"));
    const at = (selector: string, within: string | null = null) => {
      const found = layout.find(rule => rule.selector === selector && rule.within === within);
      expect(found, `${selector} ${within ?? ""}`).toBeDefined();
      return found!.body;
    };
    const rail = at(".rail"), row = at(".railLink"), ICONS = ':global(:root[data-look-rail="icons"])';
    // A row gives way down to its least height, never less.
    expect(declaration(row, "height")).toBe("var(--control)");
    expect(declaration(row, "flex")).toMatch(/^0 1 /);
    const least = px(declaration(row, "min-height"));
    expect(least).toBeGreaterThanOrEqual(24);
    expect(least).toBeLessThan(control);
    // Icons only is the tallest: Sign out stands in a row of its own.
    const signOut = px(declaration(at(".accountRow .accountOut"), "height"));
    const between = px(declaration(at(`${ICONS} .accountRow`), "gap"));
    const top = px(declaration(rail, "top"));
    /** The rail's inside at its shortest: the rows, the account's two, and a gap between any two children (the spacer is one). */
    const shortest = (rows: number, gap: number, padding: number, account: number) =>
      rows * least + account + between + signOut + (rows + 1) * gap + 2 * padding;
    // Eight sections, then Users, Docs and Settings for an administrator.
    const room = 600 - top - gutter;
    expect(shortest(11, px(declaration(rail, "gap")), px(declaration(rail, "padding")?.split(" ")[0]), control)).toBeLessThanOrEqual(room);
    // And the operator's two, whose rows have closed up at this height.
    const SHORT = "@media (max-height: 736px)", closed = at(".rail:has([data-operator])", SHORT);
    expect(shortest(13, px(declaration(closed, "gap")), px(declaration(closed, "padding-block")),
      px(declaration(at(".rail:has([data-operator]) .railLink", SHORT), "height")))).toBeLessThanOrEqual(room);
    // For a finger Sign out is as high as a row, in a row of its own there too.
    const TOUCH = "@media (hover: none)", CLOSED = ':global(:root:not([data-look-rail="open"]))';
    expect(declaration(at(".accountRow .accountOut", TOUCH), "height")).toBe("var(--control)");
    expect(px(declaration(at(`${CLOSED} .accountRow`, TOUCH), "gap"))).toBe(between);
    expect(shortest(11, px(declaration(rail, "gap")), px(declaration(rail, "padding")?.split(" ")[0]), control) + control - signOut).toBeLessThanOrEqual(room);
    // Below that the rail scrolls up and down; its labels are still cut at its edge while it opens.
    expect(declaration(rail, "overflow")).toBe("hidden auto");
  });

  it("expands the rail on keyboard focus only under Opens on hover, in a window with room for that", () => {
    const layout = scopedRules(readFileSync(LAYOUT, "utf8"));
    const FOCUS = ".rail:has(:focus-visible)", REDUCED = "@media (prefers-reduced-motion: reduce)";
    const focusRules = layout.filter(rule => rule.selector.includes(FOCUS) && rule.within !== REDUCED);
    // Narrower, the button at its top opens it and shuts it, whatever has the focus.
    expect(new Set(focusRules.map(rule => rule.within))).toEqual(new Set([BESIDE]));
    expect(focusRules.length).toBeGreaterThanOrEqual(3);
    for (const rule of focusRules) {
      expect(rule.selector, rule.selector).toContain(':not([data-look-rail="icons"])');
      expect(rule.selector, rule.selector).toContain(':not([data-look-rail="open"])');
    }
    // Reduced motion quiets those same rules: each focus reveal that waits
    // (a transition delay) has a reduced-motion rule of the very same
    // selector, gate included, or the gated reveal would outweigh it and
    // keep its delay.
    const waiting = focusRules.filter(rule => declaration(rule.body, "transition-delay") !== undefined).map(rule => rule.selector).sort();
    // The rail itself and its labels.
    expect(waiting.length).toBeGreaterThanOrEqual(2);
    const quieting = layout.filter(rule => rule.selector.includes(FOCUS) && rule.within === REDUCED);
    expect(quieting.map(rule => rule.selector).sort()).toEqual(waiting);
    for (const rule of quieting) {
      expect(declaration(rule.body, "transition-delay"), rule.selector).toBe("0s");
      expect(declaration(rule.body, "transition-duration"), rule.selector).toBe("0.01s");
    }
    // Under Always open the labels and the sign-out stand shown.
    const shown = read(LAYOUT).filter(rule => rule.selector.startsWith(':global(:root[data-look-rail="open"])'));
    expect(shown.some(rule => rule.selector.endsWith(".railLabel") && declaration(rule.body, "opacity") === "1")).toBe(true);
    expect(shown.some(rule => rule.selector.endsWith(".accountOut") && declaration(rule.body, "opacity") === "1")).toBe(true);
  });
});
