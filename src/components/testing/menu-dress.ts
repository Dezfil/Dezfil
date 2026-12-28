import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { cssRules, mayReach, moduleClass, type CssRule } from "./css-rules";
import type { HostElement } from "./dom-host";

/**
 * Whether an open menu is the kit's, or dresses itself: its sheet and its
 * rows wear the kit's classes, no rule outside the kit that can reach them
 * sets a ground, an edge, a shadow, an ink or a room of their own, its lines
 * are the kit's, its icons stand on every row or on none, and a red row is
 * the last, after a line. Read off a menu mounted in the DOM host and the
 * stylesheets that gave its elements their classes.
 */

export const KIT = "src/components/ui/Menu.module.css";
const kit = (name: string) => moduleClass(name, KIT);
const wears = (el: HostElement, name: string) => el.className.split(/\s+/).includes(name);

/** Every rule of the app's stylesheets, the global ones too, but the kit menu's. */
export function rulesOutsideTheKit(): CssRule[] {
  const out: CssRule[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const at = path.posix.join(dir, entry);
      if (statSync(at).isDirectory()) walk(at);
      else if (at.endsWith(".css") && at !== KIT) out.push(...cssRules(at));
    }
  };
  walk("src");
  return out;
}

/** What gives a sheet or a row its look. */
const DRESS = /^(background|border|box-shadow|(-webkit-)?backdrop-filter|outline|padding|color(?!-scheme)|font)(-|$)/;
/** What gives the kit's line its look: its edge, and the room around it. */
const LINE_DRESS = /^(background|border|margin|padding|height|opacity)(-|$)/;
/** The properties a row of the kit keeps its inks and its ground in. */
const ROW_PAINT = /^--row-(ink|mark|lit|ground)$/;
const declarations = (rule: CssRule) => [...rule.body.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)]
  .map(([, property, value]) => [property, value.trim()] as const);
const sets = (which: RegExp) => (rule: CssRule) => [...new Set(declarations(rule).map(([property]) => property).filter((property) => which.test(property)))];
const dress = sets(DRESS);
/** What draws a line on anything else in the sheet: an edge above or below it, or a box one pixel high. */
const line = (rule: CssRule) => declarations(rule)
  .filter(([property, value]) => (/^border(-(top|bottom|block)(-(start|end))?)?$/.test(property) && !/^(0(px)?|none)$/.test(value))
    || (property === "height" && value === "1px"))
  .map(([property]) => property);

/** The rules that set a row's paint past the row: wherever they stand, it is the kit's to set. */
export const rowPainters = (outside: readonly CssRule[]) =>
  outside.filter((rule) => sets(ROW_PAINT)(rule).length > 0).map((rule) => `${rule.file} ${rule.selector}`);

export const isRow = (el: HostElement) => /^(menuitem(radio|checkbox)?|option)$/.test(el.getAttribute("role") ?? "");
/** The kit's check, which marks a choice and is no icon. */
export const TICK = "M20 6L9 17l-5-5";

/** A drawing that stands before the row's first words, a tick or its room left out. */
function hasIcon(row: HostElement): boolean {
  let found: boolean | null = null;
  const walk = (el: HostElement) => {
    for (const child of el.childNodes) {
      if (found !== null) return;
      if (!("tagName" in child)) { if (child.textContent.trim()) found = false; continue; }
      const node = child as HostElement;
      if (node.tagName.toLowerCase() === "svg") {
        if (!node.querySelectorAll("path").some((p) => p.getAttribute("d") === TICK)) found = true;
      } else walk(node);
    }
  };
  walk(row);
  return found === true;
}

const said = (el: HostElement) => el.textContent.replace(/\s+/g, " ").trim();

export interface DressExceptions {
  /** Pressable things inside the sheet that are no rows of it. */
  notRows?: (row: HostElement) => boolean;
  /** Rows that carry no icon though the rows around them do. */
  bare?: (row: HostElement) => boolean;
  /** The menu asks again before it acts: its red row comes first, without icon or line. */
  asksAgain?: boolean;
}

export function dressProblems(sheet: HostElement, outside: readonly CssRule[], except: DressExceptions = {}): string[] {
  const out: string[] = [];
  const say = (problem: string) => { if (!out.includes(problem)) out.push(problem); };
  const inside = sheet.descendants();
  const pressable = inside.filter(isRow);
  const rows = pressable.filter((row) => !except.notRows?.(row));
  const paint = (el: HostElement, of: (rule: CssRule) => string[], what: string) => {
    for (const rule of outside) {
      const set = of(rule);
      if (set.length && mayReach(rule, el)) say(`${rule.file.replace("src/components/", "")} ${rule.selector} ${what}: ${set.join(", ")}`);
    }
  };

  if (!wears(sheet, kit("sheet"))) say("the sheet is not the kit's");
  paint(sheet, dress, "dresses the sheet");
  if (rows.some((row) => !wears(row, kit("item")))) say("its rows are not the kit's");
  for (const row of rows) paint(row, dress, "dresses a row");

  // Lines: whatever stands beside the rows, not what a row or a pill holds.
  const isLine = (el: HostElement) => el.getAttribute("role") === "separator" || el.tagName === "HR";
  const beside = inside.filter((el) => !pressable.some((row) => row.contains(el)));
  if (beside.some((el) => isLine(el) && !wears(el, kit("line")))) say("it draws a line that is not the kit's");
  for (const el of beside) {
    if (wears(el, kit("line"))) paint(el, sets(LINE_DRESS), "dresses the line");
    else paint(el, line, "draws a line");
  }

  const bare = rows.filter((row) => !hasIcon(row) && !except.bare?.(row));
  if (!except.asksAgain && bare.length && rows.some(hasIcon)) say(`icons on only some rows: none on ${bare.map(said).join(", ")}`);

  // A red row ends the menu, after a line; alone it needs none.
  for (const row of rows.filter((one) => one.hasAttribute("data-danger"))) {
    if (except.asksAgain || rows.length === 1) continue;
    if (row !== rows.at(-1)) say(`${said(row)} is red and not the last row`);
    const before = beside.filter((el) => wears(el, kit("line")));
    const order = inside.indexOf(row), above = inside.indexOf(rows[rows.indexOf(row) - 1] ?? row);
    if (!before.some((el) => inside.indexOf(el) < order && inside.indexOf(el) > above)) say(`${said(row)} is red with no line above it`);
  }
  return out;
}
