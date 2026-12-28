import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: a plain-JS module shared with the source collector's other readers, no declaration file on purpose.
import { collect, fieldUses, judge, KIT_COMPONENT, KIT_SHEET } from "../scripts/field-uses.mjs";

/**
 * The field boundary. A field, a dropdown, the box around a search and the
 * name above a field have one look, and the kit draws it
 * (src/components/ui/Field.module.css): white to type in, grey when held,
 * one focus ring, one caret. A form that paints its own brings back the
 * mix this ended, where a field one can use looked switched off.
 *
 * The check reads the whole interface and fails on
 *
 *   - a dropdown drawn outside the kit's component;
 *   - a rule outside the kit that reaches a field and sets its ground,
 *     edge, outline or shadow, hover and focus included, or a dropdown's
 *     padding (a long value would run under the caret);
 *   - the same on a box of a form's own that shows the focus of the field
 *     in it: that box is what is seen, and it lights up for every button
 *     in it as well;
 *   - the name of a field in capitals of any kind.
 *
 * field-boundary.allowed.json holds the places that stay, each with the
 * reason in `why`. The list is compared both ways: a place it does not name
 * fails, and so does a row nothing answers to any more. What the collector
 * cannot read at all is named by the faint boundary's own list.
 */

type Row = { check: string; id: string; why?: string; goes?: boolean };
type Finding = { check: string; key: string; message: string };

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const ALLOWED = JSON.parse(readFileSync(path.join(HERE, "field-boundary.allowed.json"), "utf8")) as Row[];

const model = collect({ root: ROOT });
const found: Finding[] = judge(fieldUses(model), ALLOWED);
const failing = (check: string) => found.filter((f) => f.check === check).map((f) => f.message);

describe("the field boundary", () => {
  it("reads the tree (the check is not vacuous)", () => {
    expect(model.stats.stylesheets).toBeGreaterThan(150);
    expect(model.elements.filter((el: { tag: string }) => el.tag === "input" || el.tag === "TextInput").length).toBeGreaterThan(60);
  });

  it("every dropdown is the kit's", () => {
    expect(failing("dropdown")).toEqual([]);
  });

  it("no rule outside the kit paints a field, or pads a dropdown", () => {
    expect(failing("paint")).toEqual([]);
  });

  it("no field's name is in capitals", () => {
    expect(failing("capitals")).toEqual([]);
  });

  it("no row outlives its place, and every exception says why", () => {
    expect(failing("list")).toEqual([]);
  });
});

/* ---- seeded trees: each old look put back, and what the check says ---- */

const KIT: [string, string][] = [
  [KIT_SHEET, ".field { background: white; } .dropdown { display: flex; } .box { border: 1px solid; } .label { color: black; }"],
  [KIT_COMPONENT, `import styles from "./Field.module.css";
export function TextInput({ className, ...rest }: { className?: string }) {
  return <input {...rest} className={className ? \`\${styles.field} \${className}\` : styles.field} />;
}
export function Select({ className, children, ...rest }: { className?: string; children?: unknown }) {
  return <span className={className ? \`\${styles.dropdown} \${className}\` : styles.dropdown}><select {...rest} className={styles.field}>{children}</select></span>;
}
export function FieldBox({ className, children }: { className?: string; children?: unknown }) {
  return <span className={className ? \`\${styles.box} \${className}\` : styles.box}>{children}</span>;
}
export function FieldLabel({ children }: { children?: unknown }) {
  return <span className={styles.label}>{children}</span>;
}`],
];
const SHEET = "src/fixture/form.module.css";
const FORM = "src/fixture/Form.tsx";
const form = (body: string) => `import styles from "./form.module.css";
import { FieldBox, FieldLabel, Select, TextInput } from "../components/ui/Field";
export function Form() {
  return <form className={styles.form}>${body}</form>;
}`;
/** What the check says about one form with this stylesheet and markup. */
const said = (css: string, body: string, allowed: Row[] = []): string[] =>
  (judge(fieldUses(collect({ sources: new Map([...KIT, [SHEET, css], [FORM, form(body)]]) })), allowed) as Finding[]).map((f) => `${f.check}: ${f.key}`);

const PLAIN = `<label className={styles.field}><FieldLabel>Name</FieldLabel><TextInput className={styles.name} /></label>`;

describe("what the check catches", () => {
  it("passes a form that sets only size, corners and text size", () => {
    expect(said(".form { gap: 12px; } .name { width: 200px; height: 34px; padding: 0 10px; border-radius: 9px; font-size: 13px; }", PLAIN)).toEqual([]);
  });

  it("a raw dropdown", () => {
    expect(said("", `<select><option>One</option></select>`)).toEqual([`dropdown: dropdown :: ${FORM} :: Form <select>`]);
  });

  it("a grey fill on a form field, by class, by tag and through the form", () => {
    expect(said(".name { background: var(--bg-raised); }", PLAIN)).toEqual([`paint: paint :: ${SHEET} :: .name { background }`]);
    expect(said(".field input { background-color: var(--bg-raised); }", PLAIN)).toEqual([`paint: paint :: ${SHEET} :: .field input { background-color }`]);
    expect(said(".form :is(input, textarea) { background: var(--bg-raised); }", PLAIN)).toEqual([`paint: paint :: ${SHEET} :: .form :is(input, textarea) { background }`]);
  });

  it("an edge, a ring or a shadow of the form's own, whatever the state", () => {
    for (const [rule, props] of [
      [".name:focus", "border-color"],
      [".name:hover", "border-color"],
      [".name:focus-visible", "outline"],
      [".name", "box-shadow"],
      [".name[aria-invalid]", "border-color"],
    ]) expect(said(`${rule} { ${props}: red; }`, PLAIN)).toEqual([`paint: paint :: ${SHEET} :: ${rule} { ${props} }`]);
  });

  it("a second ring: a mark of the form's own on what holds the field while it has the focus", () => {
    const search = `<label className={styles.search}><TextInput /></label>`;
    expect(said(".search:focus-within { border-color: var(--accent); }", search)).toEqual([`paint: paint :: ${SHEET} :: .search:focus-within { border-color }`]);
    expect(said(".form:focus-within .search { border-color: var(--accent); }", search)).toEqual([`paint: paint :: ${SHEET} :: .form:focus-within .search { border-color }`]);
    expect(said(".search { border: 1px solid; }", search)).toEqual([]);
  });

  it("the ground and the edge of a box that shows the focus of the field in it, though the field itself is bare", () => {
    const people = `<label className={styles.people}><button>Remove</button><input className={styles.bare} /></label>`;
    const mark = `paint: paint :: ${SHEET} :: .people:has(:focus) { outline }`;
    expect(said(".people:has(:focus) { outline: 2px solid; } .people { background: var(--bg-raised); border: 1px solid; }", people).sort()).toEqual([`paint: paint :: ${SHEET} :: .people { background, border }`, mark]);
  });

  it("paint on the kit's box and on the dropdown's frame", () => {
    expect(said(".search { background: white; }", `<FieldBox className={styles.search}><input /></FieldBox>`)).toEqual([`paint: paint :: ${SHEET} :: .search { background }`]);
    expect(said(".pick { border: 0; width: 120px; }", `<Select className={styles.pick} />`)).toEqual([`paint: paint :: ${SHEET} :: .pick { border }`]);
  });

  it("a dropdown's padding, on the dropdown and on its frame", () => {
    expect(said(".pick select { padding: 0 8px; }", `<span className={styles.pick}><Select /></span>`)).toEqual([`paint: paint :: ${SHEET} :: .pick select { padding }`]);
    expect(said(".pick { padding: 0 8px; }", `<Select className={styles.pick} />`)).toEqual([`paint: paint :: ${SHEET} :: .pick { padding }`]);
  });

  it("a field's name in capitals, set on the name or around it", () => {
    expect(said(".field { text-transform: uppercase; }", PLAIN)).toEqual([`capitals: capitals :: ${SHEET} :: .field { text-transform }`]);
    expect(said(".field > span { font-variant-caps: small-caps; }", PLAIN)).toEqual([`capitals: capitals :: ${SHEET} :: .field > span { font-variant-caps }`]);
    expect(said(".form { text-transform: capitalize; }", PLAIN)).toEqual([`capitals: capitals :: ${SHEET} :: .form { text-transform }`]);
    expect(said(".head { text-transform: uppercase; }", `<h2 className={styles.head}>Tables</h2>${PLAIN}`)).toEqual([]);
  });

  it("leaves what is not typed in alone", () => {
    expect(said(".swatch { border: 0; } .check { background: green; }", `<input type="color" className={styles.swatch} /><label><input type="checkbox" className={styles.check} />On</label>`)).toEqual([]);
  });

  it("an exception holds with a reason, and falls when nothing uses it", () => {
    const row = { check: "paint", id: `${SHEET} :: .name { background }` };
    const css = ".name { background: var(--bg-raised); }";
    expect(said(css, PLAIN, [{ ...row, why: "it floats on the map" }])).toEqual([]);
    expect(said(css, PLAIN, [row])).toEqual([`list: paint :: ${row.id}`]);
    expect(said("", PLAIN, [{ ...row, why: "it floats on the map" }])).toEqual([`list: paint :: ${row.id}`]);
  });
});
