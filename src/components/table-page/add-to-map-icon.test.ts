import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { cssBlocks } from "../testing/css-rules";
import { IconAddToMap } from "../gallery-icons";
import { PlusIcon } from "../ui/icons";

it("the page's main button gives the icons that carry no size of their own one, and leaves the others theirs", () => {
  const rule = cssBlocks(readFileSync("src/components/gallery.module.css", "utf8")).find((b) => b.selector === ".primary svg:not([width])");
  expect(rule?.body).toMatch(/width: 15px/);
  expect(rule?.body).toMatch(/height: 15px/);
  // What the rule is for: a stroke icon without a size draws 0 by 0 in a flex row.
  expect(renderToStaticMarkup(IconAddToMap())).not.toMatch(/<svg[^>]* width=/);
  expect(renderToStaticMarkup(PlusIcon())).toMatch(/<svg[^>]* width=/);
});
