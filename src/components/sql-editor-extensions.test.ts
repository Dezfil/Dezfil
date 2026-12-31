import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  completionLook,
  editorLook,
  errorMarkExtensions,
  errorMarkField,
  referencedTables,
  setErrorMark,
  tokenRangeAt,
} from "./sql-editor-extensions";

describe("referencedTables", () => {
  const known = ["berlin_cafes", "districts", "routes"];
  it("finds tables after FROM and JOIN, once each, known only", () => {
    expect(
      referencedTables(
        'SELECT * FROM berlin_cafes c JOIN "districts" d ON 1 JOIN nope n ON 1 JOIN berlin_cafes x ON 1',
        known,
      ),
    ).toEqual(["berlin_cafes", "districts"]);
  });
  it("ignores a subquery keyword and an alias-only reference", () => {
    expect(referencedTables("SELECT * FROM (SELECT 1) AS q", known)).toEqual([]);
  });
  it("finds a dataset by the name its reader types: someone else's qualified, beside one's own same-named one", () => {
    const typed = ["roads", "ada.roads", "ada.rivers"];
    expect(referencedTables("SELECT * FROM roads JOIN ada.roads o ON true", typed)).toEqual(["roads", "ada.roads"]);
    expect(referencedTables('SELECT * FROM "ada"."rivers"', typed)).toEqual(["ada.rivers"]);
    expect(referencedTables("SELECT * FROM ada.roads", ["roads"])).toEqual([]);
    expect(referencedTables("SELECT * FROM main.roads JOIN cy.roads c ON true", typed)).toEqual([]);
  });
});

describe("tokenRangeAt", () => {
  const doc = EditorState.create({ doc: "SELECT *\nFROM nope_table) AS q\n" }).doc;
  it("marks the identifier run containing the column", () => {
    const r = tokenRangeAt(doc, { line: 2, column: 6 });
    expect(doc.sliceString(r.from, r.to)).toBe("nope_table");
    expect(r.lineFrom).toBe(doc.line(2).from);
  });
  it("marks one glyph when the caret sits on punctuation", () => {
    const r = tokenRangeAt(doc, { line: 2, column: 16 });
    expect(doc.sliceString(r.from, r.to)).toBe(")");
  });
  it("clamps an out-of-range position to the document", () => {
    const r = tokenRangeAt(doc, { line: 99, column: 99 });
    expect(r.lineFrom).toBe(doc.line(doc.lines).from);
  });
});

describe("the error mark field", () => {
  it("sets on the effect and clears on the next edit", () => {
    let state = EditorState.create({
      doc: "SELECT *\nFROM nope",
      extensions: [errorMarkExtensions()],
    });
    state = state.update({ effects: setErrorMark.of({ line: 2, column: 6 }) }).state;
    let n = 0;
    state.field(errorMarkField).between(0, state.doc.length, () => { n++; });
    expect(n).toBe(2); // the line wash and the token underline
    state = state.update({ changes: { from: 0, insert: " " } }).state;
    let after = 0;
    state.field(errorMarkField).between(0, state.doc.length, () => { after++; });
    expect(after).toBe(0);
    state = state.update({ effects: setErrorMark.of({ line: 1, column: 1 }) }).state;
    state = state.update({ effects: setErrorMark.of(null) }).state;
    let cleared = 0;
    state.field(errorMarkField).between(0, state.doc.length, () => { cleared++; });
    expect(cleared).toBe(0);
  });
});

describe("the editor's look", () => {
  /** The text sizes the editor's state sets, and whether it wraps. */
  const look = (extension: ReturnType<typeof editorLook>) => {
    const state = EditorState.create({ extensions: [extension] });
    const css = state.facet(EditorView.styleModule).map((module) => module.getRules()).join("\n");
    return {
      sizes: [...css.matchAll(/font-size:\s*([\d.]+px)/g)].map((m) => m[1]),
      wraps: state.facet(EditorView.contentAttributes).some((a) => typeof a === "object" && a.class === "cm-lineWrapping"),
    };
  };

  it("is 12 px and unwrapped where the host asks for neither", () => {
    expect(look(editorLook({}))).toEqual({ sizes: ["12px"], wraps: false });
  });

  it("is wrapped at 12 px where the host asks for the wrap alone", () => {
    expect(look(editorLook({ wrap: true }))).toEqual({ sizes: ["12px"], wraps: true });
  });

  it("takes every text size the console offers, wrapped or not", () => {
    for (const px of [11, 12, 13, 14, 16]) {
      expect(look(editorLook({ textSize: px, wrap: px === 16 }))).toEqual({ sizes: [`${px}px`], wraps: px === 16 });
    }
  });
});

describe("the completion list", () => {
  /** The list's own rule as the editor injects it, by property. */
  const list = () => {
    const state = EditorState.create({ extensions: [completionLook] });
    const css = state.facet(EditorView.styleModule).map((module) => module.getRules()).join("\n");
    const rule = css.split("}").find((text) => /\.cm-tooltip\.cm-tooltip-autocomplete\s*\{/.test(text))!;
    return { rule, declared: Object.fromEntries(rule.slice(rule.indexOf("{") + 1).split(";").map((part) => part.split(/:(.*)/s).map((bit) => bit.trim())).filter(([name]) => name)) };
  };

  it("is a menu: its ground, blur, edge and shadow are the menu role's, so a look restating the menus reaches it", () => {
    expect(list().declared).toMatchObject({
      "background-color": "var(--surface-menu-fill)",
      "backdrop-filter": "var(--surface-menu-blur)",
      border: "var(--surface-menu-edge)",
      "box-shadow": "var(--surface-menu-shadow)",
    });
  });

  it("types no lift, ground or edge of its own", () => {
    const { declared } = list();
    for (const property of ["background-color", "background", "backdrop-filter", "border", "border-color", "box-shadow"]) {
      if (property in declared) expect(declared[property], property).toMatch(/^var\(--surface-menu-[a-z]+\)$/);
    }
  });

  it("has lines of a finger's size on a touch screen, 44 px with their padding", () => {
    const state = EditorState.create({ extensions: [completionLook] });
    const css = state.facet(EditorView.styleModule).map((module) => module.getRules()).join("\n");
    const touch = /@media \(pointer: coarse\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const px = (property: string) => Number(new RegExp(`${property}:\\s*(\\d+)px`).exec(touch)?.[1] ?? 0);
    expect(touch).toMatch(/\.cm-tooltip\.cm-tooltip-autocomplete > ul > li/);
    expect(2 * px("padding") + px("line-height")).toBeGreaterThanOrEqual(44);
  });

  it("is the editor's own, and the rule the page's lens finds among the menus", () => {
    expect(list().rule).toMatch(/var\(\s*--surface-menu-blur\s*[,)]/);
    const editor = readFileSync("src/components/SqlEditor.tsx", "utf8");
    expect(editor).toMatch(/^\s+completionLook,$/m);
    expect(editor).not.toContain("cm-tooltip");
  });
});
