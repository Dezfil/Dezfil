import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseRules } from "../../scripts/check-class-pairs.mjs";

/** What a table's Map preview says of its features, and the credit of its
 * basemap, stand in the same foot. In a browser the credit is 354 wide, 15
 * from the side, 26 high and 10 from the foot; the longest line, "5,000
 * features drawn, of 1,234,567 rows" with "Polygons", is 298 wide. */
const CREDIT = { width: 354, side: 15, top: 10 + 26 }, LINE = 298;

type Rule = { selectors: string[]; context: string; decls: { prop: string; value: string }[] };
const rules: Rule[] = parseRules(readFileSync("src/components/TablePreviewMap.module.css", "utf8"));
/** How high over the foot the line stands in a pane this wide. */
const footIn = (pane: number) => {
  let foot = NaN;
  for (const { selectors, context, decls } of rules) {
    const most = /^@container \(max-width: (\d+)px\)$/.exec(context);
    if (!selectors.includes(".readout") || (context && !(most && pane <= Number(most[1])))) continue;
    foot = Number.parseInt(decls.find(({ prop }) => prop === "bottom")?.value ?? `${foot}`, 10);
  }
  return foot;
};

it("stands over the credit wherever its longest line would reach it, and beside it where not", () => {
  for (let pane = 400; pane <= 1500; pane += 1) {
    const meets = pane / 2 + LINE / 2 + 8 > pane - CREDIT.side - CREDIT.width;
    if (meets) expect(footIn(pane), `${pane}`).toBeGreaterThanOrEqual(CREDIT.top + 6);
  }
  expect(footIn(1160), "in a window 1280 wide").toBe(12);
  // On a phone the credit takes two lines.
  expect(footIn(270)).toBeGreaterThanOrEqual(10 + 46 + 6);
  // The pane is what the two steps above are measured by.
  expect(rules.find(({ selectors }) => selectors.includes(".pane"))!.decls.find(({ prop }) => prop === "container-type")?.value).toBe("inline-size");
});
