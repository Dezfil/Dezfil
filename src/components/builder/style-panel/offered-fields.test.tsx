import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LayerField } from "@/lib/layer-service";
import type { FillPaint } from "@/lib/style/style";
import type { LayerViz } from "@/lib/viz";
import { mountForm } from "../../testing/field-host";
import { colorFields, namedFields } from "./offered-fields";
import { PaintControls } from "./PaintControls";
import { fillWords } from "./section-words";

/** The columns a layer's settings offer, in the words a person knows them by. */

const CELL: LayerField[] = [{ name: "value", type: "DOUBLE", numeric: true, kind: "numeric" }, { name: "count", type: "BIGINT", numeric: true, kind: "numeric" }];
const cells = (aggregate: object) => ({ type: "hexbin", cellKm: 1, aggregate }) as LayerViz;
const said = (fields: { name: string; words: string }[]) => fields.map(({ name, words }) => [name, words]);

describe("what a cell is colored by", () => {
  it("is the count, once, where the cells count points", () => {
    expect(said(colorFields(CELL, cells({ fn: "count" }), "value"))).toEqual([["value", "Count of points"]]);
    // A layer colored by the other of the two keeps it.
    expect(said(colorFields(CELL, cells({ fn: "count" }), "count"))).toEqual([["count", "Count of points"]]);
    expect(said(colorFields(CELL, cells({ fn: "count" }), null))).toEqual([["value", "Count of points"]]);
  });

  it("is which value of which column, or the count", () => {
    expect(said(colorFields(CELL, cells({ fn: "avg", attribute: "depth_km" }), "value"))).toEqual([["value", "Average of depth km"], ["count", "Count of points"]]);
    expect(said(colorFields(CELL, cells({ fn: "max", attribute: "riders" }), "value"))).toEqual([["value", "Highest riders"], ["count", "Count of points"]]);
  });

  it("is said the same in the tooltip's list", () => {
    expect(said(namedFields(CELL, cells({ fn: "sum", attribute: "riders" }), null))).toEqual([["value", "Sum of riders"], ["count", "Count of points"]]);
  });
});

it("is what the closed section says", () => {
  const by = (attribute: string) => ({ type: "quantile", attribute, palette: "x", method: "quantile", breaks: [1], colors: [] }) as unknown as FillPaint;
  expect([fillWords(by("value"), cells({ fn: "count" })), fillWords(by("value"), cells({ fn: "avg", attribute: "riders" })), fillWords(by("value"), { type: "points" } as LayerViz)])
    .toEqual(["By count of points", "By average of riders", "By value"]);
});

describe("the columns of any other layer", () => {
  const own: LayerField[] = [
    { name: "count", type: "BIGINT", numeric: true, kind: "numeric" }, { name: "names", type: "STRUCT(a VARCHAR)", numeric: false, kind: "text" },
    { name: "tags", type: "VARCHAR[]", numeric: false, kind: "text" }, { name: "waited", type: "INTERVAL", numeric: false, kind: "text" },
  ];
  it("keep their names, and those of lists and rows give no categories", () => {
    expect(said(colorFields(own, { type: "points" } as LayerViz, null))).toEqual([["count", "count"], ["waited", "waited"]]);
    expect(said(colorFields(own, { type: "points" } as LayerViz, "tags"))).toEqual([["count", "count"], ["tags", "tags"], ["waited", "waited"]]);
    expect(said(namedFields(own, { type: "points" } as LayerViz, null)).map(([name]) => name)).toEqual(["count", "names", "tags", "waited"]);
  });
});

describe("Color by", () => {
  let page: ReturnType<typeof mountForm>;
  beforeEach(() => { page = mountForm(); });
  afterEach(() => page.unmount());

  it("lists the words", async () => {
    const paint = { type: "constant", color: { r: 1, g: 2, b: 3, a: 1 } } as FillPaint;
    await page.render(<PaintControls channel="Fill" paint={paint} fields={CELL} viz={cells({ fn: "avg", attribute: "riders" })} disabled={false}
      constantFallback={{ r: 1, g: 2, b: 3, a: 1 }} onPaint={() => {}} classify={async () => null} recolor={async () => null} fetchStats={async () => null} />);
    expect(page.one('[aria-label="Fill color attribute"]').querySelectorAll("option").map((option) => option.textContent)).toEqual(["Single color", "Average of riders", "Count of points"]);
  });
});
