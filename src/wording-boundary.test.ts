import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * One way to write it. Three things people read are written in one form
 * across the app, and each slips back easily because the browser or the
 * keyboard offers another:
 *
 * - a date or a time comes from src/components/when.ts, never from the
 *   browser's own form, which changes with its language, nor built by hand;
 * - the coordinate system is "WGS 84", with its space;
 * - an arrow on a screen is the icon, never a typed character.
 *
 * Read through the TypeScript AST, so a comment never counts.
 */

const ROOT = "src";

/** Where dates and times are written. */
const WRITER = "src/components/when.ts";
/** The API's own documentation keeps its prose. */
const API_PROSE = /^src\/lib\/api\/openapi[^/]*\.ts$/;
/** What the tools tell an agent of their parameters, in the API's words. */
const TOOL_PROSE = "src/lib/operations/catalog.ts";
/** The names a file may give the system by: read, never shown. */
const NAMES_READ = new Set(["src/lib/crs.ts"]);

/** Not "+datum=WGS84", a projection's own writing for the engine. */
const SYSTEM = /(?<!=)\bWGS84\b/;
const ARROW = /[←→↔➜▸▾▶►]/;

/** What only a date is asked for: a number's own form has none of these. */
const DATE_PARTS = /^(dateStyle|timeStyle|weekday|era|year|month|day|hour|minute|second|timeZone|timeZoneName|hour12|hourCycle)$/;

export type Slip = "date" | "system" | "arrow";

export function slips(file: string, source: string): { slip: Slip; site: string }[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const lines = source.split("\n");
  const found = new Map<string, { slip: Slip; site: string }>();
  /** The line the slip stands on: a text can start lines above it. */
  const record = (slip: Slip, node: ts.Node, word?: RegExp) => {
    const at = word ? node.getFullStart() + Math.max(0, node.getFullText(sf).search(word)) : node.getEnd() - 1;
    const site = `${file} :: ${lines[sf.getLineAndCharacterOfPosition(at).line].trim()}`;
    found.set(`${slip} ${site}`, { slip, site });
  };
  // What the file itself says is a date, by name: `const d = new Date(…)` and `(at: Date)`.
  const dates = new Set<string>();
  const isDate = (node: ts.Expression): boolean => (ts.isNewExpression(node) && node.expression.getText(sf) === "Date") || (ts.isIdentifier(node) && dates.has(node.text));
  const learn = (node: ts.Node) => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)
      && (node.type?.getText(sf) === "Date" || (node.initializer !== undefined && isDate(node.initializer)))) dates.add(node.name.text);
    ts.forEachChild(node, learn);
  };
  learn(sf);
  const asksForDate = (node: ts.Node) => ts.isCallExpression(node) && node.arguments.some((given) => ts.isObjectLiteralExpression(given)
    && given.properties.some((one) => one.name !== undefined && DATE_PARTS.test(one.name.getText(sf))));
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text;
      if (name === "toLocaleDateString" || name === "toLocaleTimeString") record("date", node);
      if (file.startsWith("src/components/") && file !== WRITER && /^get(Hours|Minutes|Seconds|Month)$/.test(name)) record("date", node);
      if (name === "toLocaleString" && (isDate(node.expression) || asksForDate(node.parent))) record("date", node);
    }
    // Asking the browser for its time zone is no writing.
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && /^Intl\.(DateTimeFormat|RelativeTimeFormat)$/.test(node.expression.getText(sf))
      && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name.text === "resolvedOptions")) record("date", node);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (!API_PROSE.test(file) && !NAMES_READ.has(file) && SYSTEM.test(node.text)) record("system", node, SYSTEM);
      if (!API_PROSE.test(file) && file !== TOOL_PROSE && ARROW.test(node.text)) record("arrow", node, ARROW);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...found.values()];
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (/\.(tsx|ts)$/.test(full) && !/\.test\./.test(full)) yield full;
  }
}

describe("one way to write it", () => {
  const files = [...walk(ROOT)];
  const found = files.flatMap((file) => slips(file, readFileSync(file, "utf8")));

  it("reads the whole tree", () => {
    expect(files.length).toBeGreaterThan(300);
    for (const file of [...NAMES_READ, WRITER, TOOL_PROSE]) expect(files).toContain(file);
    expect(files.some((file) => API_PROSE.test(file))).toBe(true);
  });

  it.each([
    ["date", "a date written in the browser's own form or by hand: use src/components/when.ts"],
    ["system", "WGS 84 has a space"],
    ["arrow", "a typed arrow on a screen: use the icon"],
  ] as const)("finds no %s written another way", (slip, why) => {
    expect(found.filter((one) => one.slip === slip).map((one) => one.site), why).toEqual([]);
  });

  it.each<[Slip, string]>([
    ["date", "export const a = (iso: string) => new Date(iso).toLocaleString();"],
    ["date", "export const a = (at: Date) => at.toLocaleDateString(undefined, { dateStyle: \"medium\" });"],
    ["date", "export const a = (at: Date) => at.toLocaleTimeString();"],
    ["date", "export const a = new Intl.DateTimeFormat(undefined, { hour: \"2-digit\" });"],
    ["date", "export const a = (at: Date) => `${at.getHours()}:00`;"],
    ["date", "export const a = (iso: string) => { const d = new Date(iso); return d.toLocaleString(); };"],
    ["date", "export const a = (at: Date) => at.toLocaleString();"],
    ["date", "export const a = (row: { at: Date }) => row.at.toLocaleString(undefined, { dateStyle: \"medium\" });"],
    ["date", "export const a = (at: number) => new Intl.DateTimeFormat().format(at);"],
    ["system", "export const A = () => <span title=\"WGS84 was assumed\" />;"],
    ["system", "export const A = () => <span>WGS84 assumed</span>;"],
    ["system", "export const a = (n: string) => `${n}: WGS84 assumed`;"],
    ["arrow", "export const A = () => <a>Open workflow →</a>;"],
    ["arrow", "export const a = { desc: \"Area + tags → table\" };"],
  ])("sees a %s slip in %s", (slip, source) => {
    expect(slips("src/components/Fake.tsx", source).map((one) => one.slip)).toEqual([slip]);
  });

  it.each([
    "// new Date().toLocaleString() → WGS84\nexport const a = 1;",
    "export const a = (n: number) => n.toLocaleString();",
    "export const a = (n: number) => n.toLocaleString(\"en-US\", { maximumFractionDigits: 1 });",
    "export const a = Intl.DateTimeFormat().resolvedOptions().timeZone;",
    "export const a = \"+proj=utm +datum=WGS84 +units=m\";",
    "export const a = \"WGS 84 assumed\";",
  ])("lets %s stand", (source) => {
    expect(slips("src/components/Fake.tsx", source)).toEqual([]);
  });
});
