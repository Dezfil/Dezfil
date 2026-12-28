/*
 * Where a form field gets its look, read from the source collector's model.
 *
 * A field, a dropdown, the box a field sits in and the name above it are
 * drawn by one kit (src/components/ui/Field.module.css), so that white
 * means "type here", grey means held, and one ring means focus, on every
 * form. A place that uses a field sets its size, its corners and its text
 * size, and for a field that is typed in, its padding. This module finds
 * what breaks that:
 *
 *   - dropdowns: a <select> drawn outside the kit's component;
 *   - paint: a rule outside the kit that reaches a field that is typed in,
 *     a dropdown or the kit's box, and sets its ground, its edge, its
 *     outline or its shadow, at rest or in any state; or one that sets
 *     such a mark on whatever holds a field while the field has the focus.
 *     What carries such a mark is the box that is seen, so its ground and
 *     its edge at rest are read with it. A dropdown's padding belongs to the kit as well: a padding of the
 *     place's own would let a long value run under the caret;
 *   - capitals: a rule that puts the name of a field in capitals, whether
 *     on the name itself or on something it sits in.
 *
 * Colour, slider, switch, file and checkbox controls are not typed in and
 * are not read here. A field drawn by a library is not seen (the code
 * editors), nor is a rule that names no class, tag or attribute (the
 * app's own focus ring in src/app/globals.css).
 */
import { bearsText, collect, descend, elementIds, elementsMatching, selectorParts, splitTop } from "./source-collector.mjs";

export { collect };

/** The kit's stylesheet and component: what is drawn there is the rule. */
export const KIT_SHEET = "src/components/ui/Field.module.css";
export const KIT_COMPONENT = "src/components/ui/Field.tsx";
/** The kit's own pieces that stand for a field: the dropdown's frame and
 * the box around a sign, a field and a key hint. */
const KIT_FRAMES = ["dropdown", "box"].map((c) => "m\t" + KIT_SHEET + "\t" + c);

/** Input types nobody types into. */
const NOT_TYPED = new Set(["checkbox", "radio", "range", "color", "file", "hidden", "button", "submit", "reset", "image"]);
/** Ground, edge, outline and shadow. A radius is the place's to set. */
const PAINT = /^(background(-color|-image)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-(color|style|width))?|outline(-(color|style|width|offset))?|box-shadow)$/;
const PADDING = /^padding(-|$)/;
const CAPITALS = /\b(uppercase|capitalize|full-width|small-caps|all-small-caps|petite-caps|all-petite-caps|unicase|titling-caps)\b/i;

const attrOf = (model, el, name) => {
  if (el.attrs.has(name)) return el.attrs.get(name);
  for (const l of el.landings ?? []) {
    const target = l.landing === null ? null : model.elements[l.landing];
    if (target?.attrs.has(name)) return target.attrs.get(name);
  }
  return undefined;
};

const wearsKitFrame = (el) => el.wears.some((alt) => KIT_FRAMES.some((t) => alt.includes(t)));
const isDropdown = (model, el) => model.tagsOf(el).includes("select") || el.wears.some((alt) => alt.includes(KIT_FRAMES[0]));

/** Whether an element is a field that is typed in, or a dropdown. */
export function isField(model, el) {
  const tags = model.tagsOf(el);
  if (tags.includes("select") || tags.includes("textarea")) return true;
  if (!tags.includes("input")) return false;
  const type = attrOf(model, el, "type");
  return !(typeof type === "string" && NOT_TYPED.has(type));
}

/** Whether a rule only holds while something inside a box has the focus,
 * asked of its subject or of anything around it. */
const holdsFocus = (sel) => selectorParts(sel.selector).some((c) => c.pseudos.some((p) => p.name === "focus-within" || (p.name === "has" && /:focus/.test(p.arg ?? ""))));

/** Whether a rule names something: a rule on everything (the app's focus
 * ring, a reset) is the ground the kit stands on. */
const namesSomething = (sel) => sel.parts.some((c) => c.tag || c.classes.length || c.globals.length || c.attrs.length);

/** Whether a rule that asks for nothing but an attribute really reaches an
 * element: the kit's field takes any attribute it is handed, so such a rule
 * (a marked row's, a page's own) would seem to reach every field. */
function reaches(sel, el) {
  const subject = sel.parts.at(-1);
  if (subject.tag || subject.classes.length || subject.globals.length || !subject.attrs.length) return true;
  return subject.attrs.every((a) => el.attrs.has(a.name));
}

const contextOf = (sel) => (sel.context ? sel.context + " " : "");
const idOf = (sel, props) => `${sel.file} :: ${contextOf(sel)}${sel.selector} { ${[...new Set(props)].sort().join(", ")} }`;

/** The elements a label names a field with: the text it bears, itself
 * included, the field left out. A label with only a checkbox, a switch or
 * a slider in it names no field of ours. */
function labelParts(model) {
  if (model.labelParts) return model.labelParts;
  const out = new Set();
  for (const el of model.elements) {
    if (!model.tagsOf(el).includes("label") && !(el.dom === false && el.callee?.file === KIT_COMPONENT && el.callee.name === "FieldLabel")) continue;
    const inside = [];
    descend(model, [el], (d) => (inside.push(d), true));
    if (!el.attrs.has("htmlFor") && !inside.some((d) => isField(model, d)) && el.dom) continue;
    for (const d of [el, ...inside]) if (!isField(model, d) && bearsText(model, d)) out.add(d);
    if (!el.dom) out.add(el);
  }
  model.labelParts = out;
  return out;
}

/** Every place that breaks the rule, as { check, id, what }. */
export function fieldUses(model) {
  const out = new Map();
  const put = (check, id, what) => {
    const key = check + " :: " + id;
    if (!out.has(key)) out.set(key, { check, id, what });
  };
  const ids = elementIds(model);
  for (const el of model.elements) {
    if (el.dom && el.tag === "select" && el.file !== KIT_COMPONENT) put("dropdown", ids.get(el.index), "a dropdown outside the kit");
  }
  const labels = labelParts(model);
  const paintOf = (sel) => sel.decls.map((d) => d.prop).filter((p) => PAINT.test(p));
  const ours = model.selectors.filter((sel) => sel.file !== KIT_SHEET && namesSomething(sel));
  /* What wears a mark of its own while a field in it has the focus. */
  const seen = new Set();
  for (const sel of ours) {
    if (!holdsFocus(sel) || sel.subject?.pseudoElement || !paintOf(sel).length) continue;
    for (const el of elementsMatching(model, sel)) {
      if (!reaches(sel, el) || isField(model, el) || wearsKitFrame(el)) continue;
      let holds = false;
      descend(model, [el], (d) => ((holds ||= isField(model, d)), true));
      if (holds) seen.add(el);
    }
  }
  for (const sel of ours) {
    const props = sel.decls.map((d) => d.prop);
    const paint = paintOf(sel);
    const padding = props.filter((p) => PADDING.test(p));
    const pseudo = sel.subject?.pseudoElement;
    if ((paint.length || padding.length) && !pseudo) {
      const reached = elementsMatching(model, sel).filter((el) => reaches(sel, el));
      if (paint.length) {
        const field = reached.find((el) => isField(model, el) || wearsKitFrame(el));
        if (field) put("paint", idOf(sel, paint), "a field's ground, edge, outline or shadow set outside the kit");
        else if (reached.some((el) => seen.has(el))) put("paint", idOf(sel, paint), "a box outside the kit that shows the focus of the field in it");
      }
      if (padding.length && reached.some((el) => isDropdown(model, el))) put("paint", idOf(sel, padding), "a dropdown's padding set outside the kit");
    }
    const capitals = sel.decls.filter((d) => (d.prop === "text-transform" || d.prop.startsWith("font-variant") || d.prop === "font") && splitTop(d.value, /\s/).some((v) => CAPITALS.test(v)));
    if (capitals.length && !pseudo) {
      const reached = elementsMatching(model, sel);
      let named = reached.some((el) => labels.has(el));
      if (!named) descend(model, reached, (d) => ((named ||= labels.has(d)), true));
      if (named) put("capitals", idOf(sel, capitals.map((d) => d.prop)), "a field's name in capitals");
    }
  }
  return out;
}

export const keyOf = (row) => row.check + " :: " + row.id;

/** The uses against a list of allowed ones, both ways: a use no row names
 * is growth, a row no use answers to is stale. */
export function judge(uses, allowed) {
  const findings = [];
  const listed = new Map();
  for (const row of allowed) {
    const key = keyOf(row);
    if (listed.has(key)) findings.push({ check: "list", key, message: `listed twice: ${key}` });
    listed.set(key, row);
    if (!uses.has(key)) findings.push({ check: "list", key, message: `nothing does this any more, take the row out: ${key}` });
    if (!row.goes && !row.why?.trim()) findings.push({ check: "list", key, message: `an exception without a reason: ${key}` });
  }
  for (const [key, use] of uses) if (!listed.has(key)) findings.push({ check: use.check, key, message: `${use.what}: ${use.id}` });
  return findings;
}
