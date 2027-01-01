import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseRules } from "../../scripts/check-class-pairs.mjs";

/**
 * What a row or a card does is often drawn only under the pointer. A finger has
 * no pointer to bring it out, and pressed it unseen: a person was out of a
 * project by a tap on an empty place. So every part that comes with the pointer
 * says what it is where there is none.
 */

type Rule = { selectors: string[]; context: string; decls: { prop: string; value: string }[] };

const HIDES: Record<string, (value: string) => boolean> = {
  opacity: (value) => parseFloat(value) === 0,
  visibility: (value) => value === "hidden",
  display: (value) => value === "none",
  "grid-template-rows": (value) => value === "0fr",
};
const lastOf = (selector: string) => selector.split(/[\s>+~]+/).at(-1)!;
/** The part a selector draws: its last class, or, where an element names it,
 * that element where it stands. */
const partOf = (selector: string) => /\.[\w-]+(?![\s\S]*\.[\w-]+)/.exec(lastOf(selector))?.[0]
  ?? selector.replace(/:(hover|focus[\w-]*)/g, "").replace(/\s*>\s*/g, " ");

/** The parts of a sheet that only a pointer brings up, each with how. */
function waitingForAPointer(css: string): string[] {
  const rules: Rule[] = parseRules(css), waiting = new Set<string>();
  const says = (rule: Rule, hides: boolean) => rule.decls.filter(({ prop, value }) => prop in HIDES && HIDES[prop](value) === hides).map(({ prop }) => prop);
  for (const rule of rules) for (const selector of rule.selectors) {
    if (!/:hover\b/.test(selector) || /:hover\b[^\s]*$/.test(lastOf(selector))) continue;
    const part = partOf(selector);
    for (const prop of says(rule, false)) {
      const about = (touch: boolean, hides: boolean) => rules.some((other) => /hover:\s*none/.test(other.context) === touch && says(other, hides).includes(prop)
        && other.selectors.some((one) => !/:(hover|focus)/.test(one) && partOf(one) === part));
      if (about(false, true) && !about(true, false)) waiting.add(part);
    }
  }
  return [...waiting];
}

/** Signs and pictures, which nobody presses, and the lists that each say it for
 * their own rows (row-lists.test.ts). */
const NOT_PRESSED: Record<string, string> = {
  "components/gallery.module.css .rowActs": "shown by each list's own sheet",
  "components/gallery.module.css .tip": "the words of a chip, which a press opens too",
  "components/workflow-canvas/WorkflowCanvas.module.css .tLabel": "a name that has no room, whole on the chosen tile",
  "components/builder/CornerDrag.module.css .handle": "the sign that a legend can be moved",
};

it("nothing that is pressed waits for a pointer where there is none", () => {
  const files = globSync("src/**/*.css");
  expect(files.length).toBeGreaterThan(100);
  const waiting = files.flatMap((file) => waitingForAPointer(readFileSync(file, "utf8")).map((part) => `${file.slice("src/".length)} ${part}`));
  expect(waiting.toSorted()).toEqual(Object.keys(NOT_PRESSED).toSorted());
});

it.each([
  [".a { opacity: 0 } .row:hover .a { opacity: 1 }", ".a"],
  [".a { opacity: 0.0 } .row:hover .a { opacity: 1 }", ".a"],
  [".a { display: none } .row:hover .a { display: flex }", ".a"],
  [".a { visibility: hidden } .row:hover > .a { visibility: visible }", ".a"],
  [".row button { opacity: 0 } .row:hover button { opacity: 1 }", ".row button"],
  ["@media (hover: hover) { .a { opacity: 0 } .row:hover .a { opacity: 1 } }", ".a"],
])("sees a part that waits for one: %s", (css, part) => {
  expect(waitingForAPointer(css)).toEqual([part]);
  expect(waitingForAPointer(`${css} @media (hover: none) { ${part} { opacity: 1; display: flex; visibility: visible } }`)).toEqual([]);
});
