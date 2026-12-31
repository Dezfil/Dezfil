import { expect, it } from "vitest";
import { cssRules, outranks, specificity } from "../testing/css-rules";

/** A control that is off looks off, and can still be seen: the buttons a
 * step's settings draw themselves, and the round ones over a map, where a
 * faded one lets the map's own words through. */
const rules = (file: string, selector: string) => cssRules(`src/components/${file}.module.css`).filter((rule) => rule.selector === selector);
const value = (file: string, selector: string, name: string) =>
  rules(file, selector).map(({ body }) => new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(body)?.[1].trim()).find(Boolean);

it.each([".addRow", ".dropRow"])("fades %s of a list of values, and lets no pointer light it", (button) => {
  const form = "builder/drawer/ParameterForm";
  expect(value(form, `${button}:disabled`, "opacity")).toBe(value("ui/Button", '.btn:is(:disabled, [aria-disabled="true"])', "opacity"));
  expect(rules(form, `${button}:hover`)).toEqual([]);
  expect(value(form, `${button}:hover:not(:disabled)`, "color")).toBe("var(--accent)");
});

it("keeps a button over the map whole, with its sign alone set back", () => {
  const off = 'button.stageBtn:is(:disabled, [aria-disabled="true"])', stack = "map/StageStack", kit = '.iconBtn:is(:disabled, [aria-disabled="true"])';
  expect(["color", "opacity", "transform"].map((name) => value(stack, off, name))).toEqual(["var(--fg-faint)", "1", "none"]);
  // The kit fades every icon button that is off, and a pointer lights the round ones.
  expect(value("ui/IconButton", kit, "opacity")).toBe("0.3");
  for (const other of [kit, ".stageBtn:hover", ".stageBtn[data-active]"]) expect(outranks(specificity(off), specificity(other)), other).toBe(true);
});
