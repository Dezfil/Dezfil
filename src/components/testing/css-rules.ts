import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { HostElement } from "./dom-host";

/**
 * Which stylesheet rule can reach an element mounted in the DOM host, and
 * how strongly, for a test that holds a rule to the element it was written
 * for. The unit suite names a CSS module's class `_<name>_<hash>`, the hash
 * taken from the stylesheet's path, so a rule's `.name` matches only the
 * class its own stylesheet gave out. Enough for descendant selectors whose
 * compounds are an optional tag, classes, `[attr*="value"]` parts and
 * pseudo-classes; any other combinator or attribute form reaches nothing.
 * `mayReach` asks the wider question, for a test that wants no rule of a
 * kind near an element whatever state it is in.
 * It computes no style and no cascade: a browser test holds what is drawn.
 */

export type CssRule = { file: string; selector: string; body: string; nested?: true };

/** A style rule as it is written: its selector list, and its own
 * declarations without those of the rules inside it. */
export type CssBlock = Omit<CssRule, "file">;

/** Every style rule of a stylesheet's text, found by its braces. A rule that
 * stands inside another, or an at-rule that does, is marked as nested: the
 * readers below know no such rule, and say so. The steps of an animation, a
 * font and a statement such as `@layer base, kit;` are no rules. A value in
 * single quotes is written in double ones, so that both read alike. */
export function cssBlocks(css: string): CssBlock[] {
  const out: CssBlock[] = [];
  const open: { head: string; own: string }[] = [];
  let run = "";
  const isStyle = ({ head }: { head: string }) => !head.startsWith("@");
  for (const [token] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{};]|[^"'{};]+/g)) {
    if (token === "{") {
      open.push({ head: run.trim().replace(/\s+/g, " ").replace(/'/g, '"'), own: "" });
      run = "";
    } else if (token === ";") {
      const block = open.at(-1);
      if (block) block.own += `${run};`;
      run = "";
    } else if (token === "}") {
      const block = open.pop();
      if (!block) throw new Error("a stylesheet closes a rule it never opened");
      const body = block.own + run, around = open.findLast(isStyle);
      run = "";
      if (open.some(({ head }) => /^@(-\w+-)?keyframes\b/.test(head))) continue;
      if (isStyle(block)) out.push({ selector: block.head, body, ...(around && { nested: true }) });
      else if (around && body.trim()) out.push({ selector: around.head, body, nested: true });
    } else run += token;
  }
  if (open.length || run.trim()) throw new Error("a stylesheet ends inside a rule");
  return out;
}

/** Every plain rule of a stylesheet (a path from the repository's root),
 * one entry per selector of a list. */
export function cssRules(file: string): CssRule[] {
  return cssRulesOf(readFileSync(file, "utf8"), file);
}

/** The same of a stylesheet's text, for a rule a test writes itself. */
export function cssRulesOf(css: string, file: string): CssRule[] {
  return cssBlocks(css).flatMap(({ selector, ...rest }) => splitList(selector).map((one) => ({ file, selector: one, ...rest })));
}

/** A selector list's members, a list inside `:is()` left whole. */
function splitList(list: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let at = 0; at <= list.length; at += 1) {
    if (list[at] === "(") depth += 1;
    if (list[at] === ")") depth -= 1;
    if (at < list.length && (list[at] !== "," || depth > 0)) continue;
    out.push(list.slice(from, at).trim());
    from = at + 1;
  }
  return out;
}

/** The selector's specificity: ids, then classes, attributes and
 * pseudo-classes, then types and pseudo-elements. */
export function specificity(selector: string): [number, number, number] {
  const attrs = (selector.match(/\[[^\]]*\]/g) ?? []).length;
  let rest = selector.replace(/\[[^\]]*\]/g, "");
  const elements = (rest.match(/::[\w-]+/g) ?? []).length;
  rest = rest.replace(/::[\w-]+/g, "");
  const ids = (rest.match(/#[\w-]+/g) ?? []).length;
  const classes = (rest.match(/\.[\w-]+/g) ?? []).length;
  const pseudos = (rest.match(/:[\w-]+/g) ?? []).length;
  const types = (rest.match(/(?:^|\s)[a-zA-Z][\w-]*/g) ?? []).length;
  return [ids, classes + attrs + pseudos, types + elements];
}

/** Whether `a` is the stronger specificity. */
export function outranks(a: [number, number, number], b: [number, number, number]): boolean {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

/** The class the unit suite gives `name` from the stylesheet `file`: a
 * module's is its own, any other stylesheet's is the name as it stands. */
export function moduleClass(name: string, file: string): string {
  if (!file.endsWith(".module.css")) return name;
  return `_${name}_${createHash("sha1").update(file).digest("hex").slice(0, 6)}`;
}

function compoundMatches(compound: string, file: string, el: HostElement): boolean {
  if (/[>+~]/.test(compound) || /\[(?![\w-]+\*="[^"]*"\])/.test(compound)) return false;
  const tag = /^[a-zA-Z][\w-]*/.exec(compound)?.[0];
  if (tag && tag.toUpperCase() !== el.tagName.toUpperCase()) return false;
  const classes = el.className.split(/\s+/);
  const plain = compound.replace(/\[[^\]]*\]/g, "");
  for (const [, name] of plain.matchAll(/\.([\w-]+)/g)) {
    if (!classes.includes(moduleClass(name, file))) return false;
  }
  for (const [, attr, value] of compound.matchAll(/\[([\w-]+)\*="([^"]*)"\]/g)) {
    if (!(el.getAttribute(attr) ?? "").includes(value)) return false;
  }
  return true;
}

/**
 * Whether `rule` reaches `target` while `anchor` is in the state the
 * selector's `:<state>` compound names: that compound matches the anchor,
 * each compound before it a further ancestor in order, and the one
 * compound after it the target inside the anchor.
 */
export function reachesInState(
  rule: CssRule,
  state: string,
  anchor: HostElement,
  target: HostElement,
): boolean {
  const compounds = rule.selector.split(" ");
  const k = compounds.findIndex((c) => c.includes(`:${state}`));
  if (k < 0 || compounds.length !== k + 2) return false;
  const matches = (compound: string, el: HostElement) => compoundMatches(compound, rule.file, el);
  if (!matches(compounds[k], anchor) || !matches(compounds[k + 1], target)) return false;
  let inside = false;
  for (let n = target.parentElement; n; n = n.parentElement) if (n === anchor) inside = true;
  if (!inside) return false;
  let up = anchor.parentElement;
  for (let i = k - 1; i >= 0; i--) {
    while (up && !matches(compounds[i], up)) up = up.parentElement;
    if (!up) return false;
    up = up.parentElement;
  }
  return true;
}

/** The attributes that say what an element is; every other one is a state
 * it may take on, and a rule that names it can reach the element then. */
const STANDING = new Set(["role", "data-danger"]);

/** One part of a compound: any element, a pseudo-class or element, a class,
 * an attribute, a tag. A pseudo-class with a list in it is read before. */
const PART = /^(?:\*|::?[\w-]+|\.([\w-]+)|\[([\w-]+)([^\]]*)\]|([a-zA-Z][\w-]*))/;

/** Whether the reader below knows every part of a rule's selector. A rule
 * nested in another is one it does not. */
export function isRead(rule: CssRule): boolean {
  if (rule.nested) return false;
  const reads = (selector: string): boolean => {
    for (let rest = selector.trim(); rest;) {
      const call = /^::?[\w-]+\(/.exec(rest);
      if (call) {
        let depth = 0, end = call[0].length - 1;
        do { if (rest[end] === "(") depth += 1; if (rest[end] === ")") depth -= 1; end += 1; } while (depth > 0 && end < rest.length);
        if (depth > 0) return false;
        const inner = rest.slice(call[0].length, end - 1);
        if (!/^(-?\d*n?([+-]\d+)?|odd|even)$/.test(inner.replace(/\s/g, "")) && !splitList(inner).every(reads)) return false;
        rest = rest.slice(end);
        continue;
      }
      const part = PART.exec(rest) ?? /^\s*[\s>+~]\s*/.exec(rest);
      if (!part) return false;
      rest = rest.slice(part[0].length);
    }
    return true;
  };
  return reads(rule.selector);
}

/** Whether one compound can match the element in some state of it and of
 * the page: classes, tags and the attributes above are read off the
 * element, a pseudo-class, a global scope and any other attribute may hold. */
function mayMatch(compound: string, file: string, el: HostElement): boolean {
  const classes = el.className.split(/\s+/);
  for (let rest = compound; rest; ) {
    const call = /^::?([\w-]+)\(/.exec(rest);
    if (call) {
      let depth = 0, end = call[0].length - 1;
      do { if (rest[end] === "(") depth += 1; if (rest[end] === ")") depth -= 1; end += 1; } while (depth > 0 && end < rest.length);
      const inner = rest.slice(call[0].length, end - 1);
      if (/^(is|where)$/.test(call[1]) && !splitList(inner).some((one) => /[\s>+~]/.test(one) || mayMatch(one, file, el))) return false;
      rest = rest.slice(end);
      continue;
    }
    // A scrollbar, a selection, a placeholder: a part of the page's own, not the element.
    if (/^::(?!before|after)/.test(rest)) return false;
    const part = PART.exec(rest);
    if (!part) return true;
    const [whole, name, attr, value, tag] = part;
    if (name && !classes.includes(moduleClass(name, file))) return false;
    if (tag && tag.toUpperCase() !== el.tagName.toUpperCase()) return false;
    if (attr && STANDING.has(attr)) {
      const held = el.getAttribute(attr), want = /^="?([^"]*)"?$/.exec(value)?.[1];
      if (held === null || (want !== undefined && held !== want)) return false;
    }
    rest = rest.slice(whole.length);
  }
  return true;
}

/** Whether a rule can reach the element in some state: hovered, focused,
 * chosen, held, on a phone. It says yes where it cannot tell. */
export function mayReach(rule: CssRule, el: HostElement): boolean {
  const parts: string[] = [];
  let depth = 0, current = "";
  for (const ch of rule.selector) {
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth -= 1;
    if (depth === 0 && /[\s>+~]/.test(ch)) {
      if (current) parts.push(current);
      current = "";
      if (ch !== " ") parts.push(ch);
    } else current += ch;
  }
  if (current) parts.push(current);
  const from = (at: number, node: HostElement): boolean => {
    if (!mayMatch(parts[at], rule.file, node)) return false;
    if (at === 0) return true;
    const combinator = /^[>+~]$/.test(parts[at - 1]) ? parts[at - 1] : " ";
    const next = combinator === " " ? at - 1 : at - 2;
    if (next < 0) return true;
    if (combinator === ">") return node.parentElement !== null && from(next, node.parentElement);
    if (combinator === " ") {
      for (let up = node.parentElement; up; up = up.parentElement) if (from(next, up)) return true;
      return false;
    }
    const siblings = node.parentElement?.children ?? [];
    const before = siblings.slice(0, siblings.indexOf(node));
    return (combinator === "+" ? before.slice(-1) : before).some((one) => from(next, one));
  };
  return parts.length > 0 && from(parts.length - 1, el);
}
