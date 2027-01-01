import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRules } from "../../scripts/check-class-pairs.mjs";

/**
 * The lists drawn in rows: Maps, Workflows, Projects, and the three of a
 * project's page. Beside the name every column has a width of its own, so in
 * a narrow card the name was what was cut, down to nothing. The host has no
 * layout, so the room of the name is worked out here from the stylesheets.
 * What a browser draws of it `e2e/rows-give-way.spec.ts` holds.
 */

type Rule = { selectors: string[]; context: string; decls: { prop: string; value: string }[] };
const sheet = (file: string): Rule[] => parseRules(readFileSync(`src/components/${file}.module.css`, "utf8"));
const gallery = sheet("gallery"), projects = sheet("ProjectsScreen"), sections = sheet("projects/HomeSections"), maps = sheet("MapsScreen");

/** The column's width in a card this wide; 0 once it has left. `where` is what
 * the list says of itself. */
function widthOf(rules: Rule[], column: string, list: string, card: number, where = ""): number {
  let width = 0, there = true;
  // A rule for the column in its list is stronger than the column's own.
  for (const selector of [`.${column}`, `.rowList .${column}`, `.${list} .${column}`, `.list${where} .${column}`]) for (const rule of rules) {
    const most = /@container \(max-width: (\d+)px\)$/.exec(rule.context);
    if (!rule.selectors.includes(selector) || (rule.context && !(most && card <= Number(most[1])))) continue;
    for (const { prop, value } of rule.decls) {
      if (prop === "width" || prop === "min-width") width = parseFloat(value);
      if (prop === "display") there = value !== "none";
    }
  }
  return there ? width : 0;
}

const shared = (...names: string[]) => names.map((name) => [name, gallery] as const);
const LISTS: [string, string, (readonly [string, Rule[]])[]][] = [
  ["Maps", "mapList", shared("colThumb", "colProject", "colMeta", "colState", "colWhen", "colActs")],
  ["Workflows", "rowList", shared("colThumb", "colMeta", "colState", "colWhen", "colActs")],
  ["Projects", "rowList", [...shared("colThumb", "colWhen"), ...["colCounts", "colPub", "colSize", "colActs"].map((name) => [name, projects] as const)]],
  ["a project's maps", "rowList", [...shared("colThumb", "colMeta", "colState", "colWhen"), ["colAct", sections]]],
  ["a project's workflows", "rowList", [...shared("colThumb", "colMeta", "colState", "colWhen"), ["colRun", sections], ["colAct", sections]]],
  ["a project's data", "rowList", [...shared("colThumb", "colWhen"), ...["colSrc", "colGeom", "colRows", "colSize", "colShared", "colAct"].map((name) => [name, sections] as const)]],
];
/** Between two columns, and at the two ends of a row. */
const GAP = 16, ENDS = 28;

describe.each(LISTS)("a row of %s", (_name, list, columns) => {
  const nameIn = (card: number) => columns.reduce((room, [column, rules]) => {
    const width = widthOf(rules, column, list, card);
    return width > 0 ? room - width - GAP : room;
  }, card - ENDS);

  it("leaves its name room to be read in, however narrow the card", () => {
    for (let card = 481; card <= 1400; card += 1) expect(nameIn(card), `a card ${card} wide`).toBeGreaterThanOrEqual(140);
  });
});

describe.each([["by something else", ":not([data-by-size])"], ["by their size", "[data-by-size]"]])("the projects sorted %s", (sorted, where) => {
  const columns = LISTS.find(([name]) => name === "Projects")![2];
  const width = (name: string, card: number) => { const [column, rules] = columns.find(([column]) => column === name)!; return widthOf(rules, column, "rowList", card, where); };
  const nameIn = (card: number) => columns.reduce((room, [column]) => room - (width(column, card) && width(column, card) + GAP), card - ENDS);

  it("leave a name room to be read in", () => {
    for (let card = 481; card <= 1400; card += 1) expect(nameIn(card), `a card ${card} wide`).toBeGreaterThanOrEqual(140);
  });

  it(`say how large each is ${sorted === "by their size" ? "in every card" : "in the card of a window 1440 wide beside an open side menu"}`, () => {
    for (let card = sorted === "by their size" ? 481 : 1162; card <= 1400; card += 1) expect(width("colSize", card), `a card ${card} wide`).toBe(72);
  });
});

describe("the table of the datasets", () => {
  const data = sheet("TablesScreen"), saying = (prop: string, value: string) => expect.objectContaining({ prop, value });
  /** As a browser draws them with their longest usual words: the source, the
   * kind of shape with where it is assumed to lie, rows, size, project, when,
   * and six buttons. */
  const DRAWN: Record<number, number> = { 2: 142, 3: 194, 4: 78, 5: 72, 6: 240, 7: 98, 8: 204 };
  const said = (card: number, column: number, prop: string) => data
    .filter((rule) => rule.selectors.some((selector) => [`.list :is(th, td):nth-child(${column})`, `.list td:nth-child(${column})`].includes(selector)))
    .filter((rule) => !rule.context || card <= Number(/@container \(max-width: (\d+)px\)$/.exec(rule.context)?.[1] ?? 0))
    .flatMap((rule) => rule.decls).findLast((decl) => decl.prop === prop)?.value;
  /** The most a column may have: a width, or what the card leaves it, with its
   * own padding in both. */
  const most = (card: number, value: string | undefined): number => {
    const [, width, less] = /^min\((\d+)px, 100cqw - (\d+)px\)$/.exec(value ?? "") ?? [];
    return width ? Math.min(Number(width), card - Number(less)) : Infinity;
  };
  const widthAt = (card: number, column: number) => said(card, column, "display") === "none" ? 0
    : Math.min(DRAWN[column], most(card, said(card, column, "max-width")));

  it("leaves a name room to be read in, with the buttons of its row in view", () => {
    for (let card = 481; card <= 1400; card += 1) {
      const others = Object.keys(DRAWN).reduce((sum, column) => sum + widthAt(card, Number(column)), 0);
      expect(card - others - ENDS, `a card ${card} wide`).toBeGreaterThanOrEqual(160);
    }
  });

  it("gives the project what is left beside such names, as long as the column is there", () => {
    const room = (card: number) => widthAt(card, 6);
    expect([1164, 1228, 1324].map(room)).toEqual([188, 240, 240]);
    for (let card = 1151; card <= 1400; card += 1) expect(room(card), `a card ${card} wide`).toBeGreaterThanOrEqual(175);
    const name = data.filter((rule) => rule.selectors.includes(".projectName")).flatMap((rule) => rule.decls);
    expect(name).toEqual(expect.arrayContaining([saying("white-space", "normal"), saying("-webkit-line-clamp", "2")]));
  });

  it("cuts a name to that room, however long it is", () => {
    const name = data.filter((rule) => rule.selectors.includes(".list td.nameCell") && !rule.context).flatMap((rule) => rule.decls);
    expect(name).toEqual(expect.arrayContaining([saying("width", "100%"), saying("max-width", "0")]));
    const words = gallery.filter((rule) => rule.selectors.includes(".nameLine > .nameText")).flatMap((rule) => rule.decls);
    expect(words).toEqual(expect.arrayContaining([saying("overflow", "hidden"), saying("text-overflow", "ellipsis")]));
  });

  it("puts the buttons under the name on a phone, and shows them to a finger", () => {
    const phone = data.filter((rule) => rule.context.endsWith("@container (max-width: 480px)"));
    expect(phone.find((rule) => rule.selectors.includes(".list tr"))?.decls).toContainEqual(saying("flex-wrap", "wrap"));
    expect(data.find((rule) => rule.context.includes("hover: none") && rule.selectors.includes(".list td:last-child > span"))?.decls).toContainEqual(saying("opacity", "1"));
  });

  it("makes the buttons large enough for a finger where only the name stands beside them", () => {
    const finger = data.filter((rule) => rule.context.includes("hover: none"));
    const button = finger.find((rule) => rule.selectors.includes(".list td:last-child > span button"));
    expect(button?.decls).toEqual(expect.arrayContaining([saying("min-width", "36px"), saying("height", "34px")]));
    const most = Number(/@container \(max-width: (\d+)px\)$/.exec(button!.context)?.[1]);
    expect(Object.keys(DRAWN).filter((column) => widthAt(most, Number(column)) > 0)).toEqual(["8"]);
    expect(finger.find((rule) => rule.context === button!.context && rule.selectors.includes(".list td:last-child > span"))?.decls).toContainEqual(saying("gap", "0"));
    // Six of them: beside the name, and on a line of their own in the card of a
    // phone 390 wide, which is 270 beside a side bar.
    expect(481 - ENDS - (6 * 36 + ENDS)).toBeGreaterThanOrEqual(160);
    expect(6 * 36).toBeLessThanOrEqual(270 - ENDS);
  });
});

it("the actions of a map and of a workflow have a line of their own under a finger, once their column has left", () => {
  const most = (rules: Rule[], selector: string, finger: boolean) => Math.max(...rules
    .filter((rule) => rule.selectors.includes(selector) && rule.context.includes("hover: none") === finger)
    .map((rule) => Number(/@container \(max-width: (\d+)px\)$/.exec(rule.context)?.[1] ?? 0)));
  const gone = most(gallery, ".rowList .colActs", false);
  expect(gone).toBeGreaterThan(480);
  expect(most(maps, ".listRowActs", true)).toBe(gone);
  expect(most(maps, ".listRowWrap > button", true)).toBe(gone);
  // Beside a side bar on a phone 390 wide the card is 270: five actions fit.
  const said = (selector: string, prop: string) => parseFloat(maps.findLast((rule) => rule.context.includes("hover: none") && rule.selectors.includes(selector) && rule.decls.some((decl) => decl.prop === prop))!.decls.find((decl) => decl.prop === prop)!.value);
  expect(said(".listRowActs", "left") + 5 * said(".listRowActs > span > button", "min-width") + 4 * said(".listRowActs > span", "gap")).toBeLessThanOrEqual(270);
});

describe("on a phone", () => {
  const declared = (rules: Rule[], selector: string, prop: string) =>
    rules.findLast((rule) => rule.context.endsWith("(max-width: 480px)") && rule.selectors.includes(selector))?.decls.find((decl) => decl.prop === prop)?.value;

  it("the name has the row's width and a second line, over the time", () => {
    expect(declared(gallery, ".rowList .listRow", "grid-template-columns")).toBe("64px minmax(0, 1fr)");
    expect([declared(gallery, ".rowList .rowName", "white-space"), declared(gallery, ".rowList .rowName", "-webkit-line-clamp")]).toEqual(["normal", "2"]);
    expect(declared(gallery, ".rowList .listRow .colWhen", "grid-column")).toBe("2");
  });

  it("a recent row gives its name the room of the word for its kind", () => {
    const recent = sheet("projects/RecentList");
    expect(declared(recent, ".kindWord", "display")).toBe("none");
    expect(declared(recent, ".text b", "white-space")).toBe("normal");
  });
});
