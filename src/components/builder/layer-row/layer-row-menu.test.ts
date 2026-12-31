import { expect, it } from "vitest";
import { cssRules } from "../../testing/css-rules";

/** A layer, a dataset and a person can be called anything, also a file name
 * of a hundred letters without a space. */
it("keeps the menu of a layer narrow, and its words inside it", () => {
  const rules = cssRules("src/components/builder/LayerList.module.css");
  const body = (selector: string) => rules.find((rule) => rule.selector === selector)?.body ?? "";
  expect(body(".menu")).toMatch(/max-width: min\(\d+px, calc\(100vw - 16px\)\)/);
  for (const words of [".menuWords", ".menuWhy"]) expect(body(words), words).toMatch(/overflow-wrap: anywhere/);
});
