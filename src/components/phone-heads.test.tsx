import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseRules } from "../../scripts/check-class-pairs.mjs";
import { HeadName, nameParts } from "./HeadName";
import { ProjectHeadActs } from "./projects/ProjectHeadActs";
import { HostElement, installDomHost } from "./testing/dom-host";
import { NARROW_WINDOW } from "./use-narrow-window";

/**
 * The head of a project's page and of a dataset's, in a window as narrow as a
 * phone's: a long name breaks after a sign, and Export project stands in the
 * menu instead of beside it. The width itself is a browser's to measure; here
 * it is what is drawn, and that the stylesheets change at the same width. The
 * head of a project goes by the room of its own row instead, all of it, since a
 * side menu that stands open takes as much of that row as a smaller window.
 */

describe("where a name may be broken", () => {
  it.each([
    ["Berlin cycling safety", ["Berlin ", "cycling ", "safety"]],
    ["cyclist_collisions_2025", ["cyclist_", "collisions_", "2025"]],
    ["tram-stops.berlin_2025 (copy)", ["tram-", "stops.", "berlin_", "2025 ", "(copy)"]],
    // A word that fits a line stays whole.
    ["e_bikes and x-rays", ["e_bikes ", "and ", "x-rays"]],
    // Nothing to break after: the stylesheet breaks it where it must.
    ["Donaudampfschifffahrtsgesellschaft", ["Donaudampfschifffahrtsgesellschaft"]],
    ["__leading_signs_and__double", ["__", "leading_", "signs_", "and__", "double"]],
    ["", [""]],
  ])("%s", (name, parts) => {
    expect(nameParts(name)).toEqual(parts);
    expect(parts.join("")).toBe(name);
  });
});

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
const proto = HostElement.prototype as unknown as Record<string, unknown>;
/** The window as wide as it is now, and what is told when that changes. */
let narrow = false;
let told: (() => void)[] = [];
beforeEach(() => {
  host = installDomHost();
  proto.getBoundingClientRect = () => ({ top: 200, left: 100, bottom: 238, right: 138, width: 38, height: 38 });
  narrow = false;
  told = [];
  Object.assign(host.window, {
    matchMedia: (query: string) => ({
      get matches() { return narrow && query === NARROW_WINDOW; },
      addEventListener: (_: string, listener: () => void) => { told.push(listener); },
      removeEventListener: (_: string, listener: () => void) => { told = told.filter((one) => one !== listener); },
    }),
  });
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  delete proto.getBoundingClientRect;
  expect(told).toEqual([]);
  host.uninstall();
  vi.unstubAllGlobals();
});
const all = (selector: string) => host.document.querySelectorAll(selector);
const resize = (to: boolean) => act(async () => { narrow = to; told.forEach((tell) => tell()); });

describe("the name in the head", () => {
  it("is one text on a wide window and on the server, and in pieces on a narrow one", async () => {
    const name = <h1><HeadName name="cyclist_collisions_2025" /></h1>;
    expect(renderToStaticMarkup(name)).toBe("<h1>cyclist_collisions_2025</h1>");
    await act(async () => root.render(name));
    expect(all("wbr")).toHaveLength(0);
    await resize(true);
    expect(all("wbr")).toHaveLength(2);
    expect(all("h1")[0].textContent).toBe("cyclist_collisions_2025");
    await resize(false);
    expect(all("wbr")).toHaveLength(0);
  });
});

const pressed: string[] = [];
const says = (name: string) => () => { pressed.push(name); };
const make = { busy: false, onMap: says("map"), onWorkflow: says("workflow"), onData: says("data") };
const acts = (props: { owns: boolean; files: boolean; exports: boolean }) => (
  <ProjectHeadActs {...props} make={props.files && props.exports ? make : null} onAdd={says("add")} onExport={says("export")} onShare={says("share")} onRename={says("rename")}
    onDelete={says("delete")} onLeave={says("leave")} />
);
const OWNER = { owns: true, files: true, exports: true };
const EDITOR = { owns: false, files: true, exports: true };
const VIEWER = { owns: false, files: false, exports: true };
const NEW = ["New map", "New workflow", "Add data", "---"];
/** The buttons in the row, by their words or their name. */
const row = () => all("[data-head-acts]")[0].querySelectorAll("button")
  .map((b) => (b.getAttribute("aria-label") ?? b.textContent).trim());
/** The open menu, line by line. */
const menu = async () => {
  const trigger = all("button").find((b) => b.getAttribute("aria-label") === "More")!;
  await act(async () => trigger.click());
  const lines = all('[role="menu"]')[0].descendants()
    .filter((el: HostElement) => el.getAttribute("role") === "menuitem" || el.getAttribute("role") === "separator")
    .map((el: HostElement) => (el.getAttribute("role") === "separator" ? "---" : el.textContent.trim()));
  return lines;
};

describe("what one can do with a project", () => {
  it.each([
    ["the owner", OWNER, ["Add items", "Share", "More"], [...NEW, "Rename", "Export project", "---", "Delete project"]],
    ["an Editor", EDITOR, ["Add items", "More"], [...NEW, "Export project", "---", "Leave project"]],
    ["a Viewer", VIEWER, ["More"], ["Export project", "---", "Leave project"]],
    ["the owner of an empty one", { ...OWNER, exports: false }, ["Add items", "Share", "More"], ["Rename", "---", "Delete project"]],
    ["a Viewer of an empty one", { ...VIEWER, exports: false }, ["More"], ["Leave project"]],
  ])("on a narrow window, for %s", async (_, who, buttons, lines) => {
    narrow = true;
    await act(async () => root.render(acts(who)));
    expect(row()).toEqual(buttons);
    expect(await menu()).toEqual(lines);
  });

  it.each([
    ["the owner", OWNER, ["Add items", "New", "Export project", "Share", "More"], ["Rename", "---", "Delete project"]],
    ["an Editor", EDITOR, ["Add items", "New", "Export project", "More"], ["Leave project"]],
    ["a Viewer", VIEWER, ["Export project", "More"], ["Leave project"]],
    ["the owner of an empty one", { ...OWNER, exports: false }, ["Add items", "Share", "More"], ["Rename", "---", "Delete project"]],
  ])("on a wide window, for %s", async (_, who, buttons, lines) => {
    await act(async () => root.render(acts(who)));
    expect(row()).toEqual(buttons);
    expect(await menu()).toEqual(lines);
  });

  it("exports from the menu too, and moves as the window is turned", async () => {
    narrow = true;
    pressed.length = 0;
    await act(async () => root.render(acts(OWNER)));
    await menu();
    await act(async () => all('[role="menuitem"]').find((item) => item.textContent.includes("Export project"))!.click());
    await menu();
    await act(async () => all('[role="menuitem"]').find((item) => item.textContent.includes("New workflow"))!.click());
    expect(pressed).toEqual(["export", "workflow"]);
    await resize(false);
    expect(row()).toContain("Export project");
  });
});

type Rule = { selectors: string[]; context: string; decls: { prop: string; value: string }[] };
const rulesOf = (file: string, selector: string): Rule[] =>
  parseRules(readFileSync(`src/components/${file}.module.css`, "utf8")).filter((rule: Rule) => rule.selectors.includes(selector));
const said = (rules: Rule[]) => rules.flatMap((rule) => rule.decls.map((d) => `${d.prop}: ${d.value}`));
/** The declarations of a rule in the narrow window. */
const inNarrow = (file: string, selector: string) => said(rulesOf(file, selector).filter((rule) => rule.context === `@media ${NARROW_WINDOW}`));

describe("a project's head goes by the room of its own row", () => {
  // The name's block asks for enough for a name in two lines, and the buttons
  // go under it where the row has not both. On a phone it stays by its arrow.
  it.each([
    [".heading", ["flex-wrap: wrap"]],
    [".headLeft", ["flex: 1 1 min(320px, 100% - 60px)", "min-width: 0"]],
    [".heading h1", ["overflow-wrap: anywhere"]],
    [".noteLine > span", ["min-width: 0", "overflow-wrap: anywhere"]],
    [".stats", ["flex-wrap: wrap"]],
    [".factWrap", ["min-width: 0"]],
    [".headActs", ["flex: 0 1 auto", "flex-wrap: wrap"]],
  ])("%s", (selector, declarations) => {
    const rules = rulesOf("projects/ProjectHome", selector);
    expect(said(rules)).toEqual(expect.arrayContaining(declarations));
    // In one place: a window's width changes none of it, and nothing cuts a word.
    expect(rules.map((rule) => rule.context).filter(Boolean)).toEqual([]);
    expect(said(rules).filter((one) => /nowrap$|ellipsis|overflow: hidden/.test(one) && one !== "flex-wrap: wrap")).toEqual([]);
  });

  it("sets the facts apart by a gap: a dot between two would begin the next line", () => {
    expect(rulesOf("projects/ProjectHome", ".stats i")).toEqual([]);
    expect(readFileSync("src/components/projects/ProjectHomeScreen.tsx", "utf8")).not.toMatch(/<i \/>/);
  });
});

describe("the stylesheets change at the same width", () => {
  it.each([
    ["TableDetailScreen", ".title h1", ["overflow: visible", "overflow-wrap: anywhere"]],
    ["TableDetailScreen", ".side", ["flex: 1 1 100%"]],
    ["gallery", ".tip", ["max-width: min(260px, 100%)"]],
  ])("%s %s", (file, selector, declarations) => {
    expect(inNarrow(file, selector)).toEqual(expect.arrayContaining(declarations));
  });
});
