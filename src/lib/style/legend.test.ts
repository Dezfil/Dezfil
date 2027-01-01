// The all-constant swatch: the one colour a flat layer draws — stroke
// for stroked geometries, fill elsewhere — and nothing when channels
// are data-driven or the visualization owns its own presentation.
// LegendFor's own null-for-constants answer is pinned too: label slots
// stay a data-driven concern.
import { describe, expect, it } from "vitest";
import type { Aggregate, LayerViz } from "../viz";
import { constantSwatch, legendFor, paintLegend } from "./legend";
import { defaultStyle } from "./defaults";
import type { FillPaint, SizeScale } from "./style";

describe("constantSwatch", () => {
  it("gives an all-constant point layer its fill", () => {
    const style = defaultStyle("POINT", 0);
    expect(style.fill.type).toBe("constant");
    expect(constantSwatch(style, undefined, "POINT")).toEqual(
      style.fill.type === "constant" ? style.fill.color : null,
    );
  });

  it("gives an all-constant line layer its stroke — the colour it draws", () => {
    const style = defaultStyle("LINESTRING", 0);
    expect(constantSwatch(style, undefined, "LINESTRING")).toEqual(
      style.stroke,
    );
  });

  it("stays null when a channel is data-driven", () => {
    const style = defaultStyle("POINT", 0);
    const driven = {
      ...style,
      fill: {
        type: "quantile" as const,
        attribute: "x",
        palette: "global_warming",
        breaks: [1],
        colors: [
          { r: 1, g: 2, b: 3, a: 1 },
          { r: 4, g: 5, b: 6, a: 1 },
        ],
      },
    };
    expect(constantSwatch(driven, undefined, "POINT")).toBeNull();
  });

  it("stays null for heatmaps — they own their presentation", () => {
    const style = defaultStyle("POINT", 0);
    expect(
      constantSwatch(style, { type: "heatmap" } as never, "POINT"),
    ).toBeNull();
  });

  it("legendFor itself still answers null for constants — slots stay data-driven", () => {
    const style = defaultStyle("POINT", 0);
    expect(legendFor(style)).toBeNull();
  });
});

describe("legendItems' special presentations stay their own", () => {
  it("a cluster keeps its count-size legend — no constant row", () => {
    const style = defaultStyle("POINT", 0);
    const legend = legendFor(style, {
      type: "cluster",
      radiusKm: 1,
    } as never);
    expect(legend).not.toBeNull();
    expect(legend!.sizes[0]?.attribute).toBe("Point count");
    expect(
      constantSwatch(style, { type: "cluster", radiusKm: 1 } as never, "POINT"),
    ).toBeNull();
  });
});

describe("the names in a legend", () => {
  const ink = { r: 1, g: 2, b: 3, a: 1 };
  const by = (attribute: string): FillPaint => ({ type: "categorical", attribute, palette: "p", map: [{ value: "a", color: ink }], other: ink });
  const sized = (attribute: string): SizeScale => ({ attribute, domain: [0, 9], range: [2, 9] });
  /** Every channel as [what it follows, what is shown]. */
  const names = (style: Parameters<typeof legendFor>[0], viz?: LayerViz) => {
    const legend = legendFor(style, viz);
    return [...(legend?.paints ?? []), ...(legend?.sizes ?? [])].map((c) => [c.attribute, c.words]);
  };
  const plain = { ...defaultStyle("POINT", 0), strokeWidth: 1 };
  const cells = (aggregate: Aggregate, height?: Aggregate): LayerViz =>
    ({ type: "hexbin", cellKm: 1, aggregate, ...(height && { elevation: { aggregate: height, height: 100 } }) });
  const people: Aggregate = { fn: "sum", attribute: "people" };

  it("are words, with the column's own name beside them", () => {
    expect(names({ ...plain, fill: by("depth_class"), pointRadiusBy: sized("magnitude"), strokeWidthBy: sized("osm_id") })).toEqual([
      ["depth_class", "Depth class"], ["magnitude", "Magnitude"], ["osm_id", "OSM ID"],
    ]);
  });

  it("are the columns' own where two would read the same, and words where one column does two things", () => {
    expect(names({ ...plain, fill: by("occurred_at"), strokeBy: by("occurredAt"), pointRadiusBy: sized("size") })).toEqual([
      ["occurred_at", "occurred_at"], ["occurredAt", "occurredAt"], ["size", "Size"],
    ]);
    expect(names({ ...plain, fill: by("km_run"), pointRadiusBy: sized("km_run") })).toEqual([["km_run", "Km run"], ["km_run", "Km run"]]);
  });

  it.each<[string, LayerViz, string[][]]>([
    ["a count", cells({ fn: "count" }), [["value", "Count"]]],
    ["a sum", cells(people), [["value", "Sum of people"]]],
    ["a grid's average", { type: "grid", cellKm: 1, aggregate: { fn: "avg", attribute: "price_eur" } }, [["value", "Average of price eur"]]],
    ["a sum that rises by the count", cells(people, { fn: "count" }), [["value", "Sum of people"], ["count", "Count"]]],
    ["a count that rises by the highest", cells({ fn: "count" }, { fn: "max", attribute: "people" }), [["value", "Count"], ["max people", "Highest people"]]],
    ["two sums that would read the same", cells({ fn: "sum", attribute: "pop_total" }, { fn: "sum", attribute: "popTotal" }),
      [["value", "Sum of pop_total"], ["sum popTotal", "Sum of popTotal"]]],
  ])("say what cells count: %s", (_case, viz, said) => {
    expect(names({ ...plain, fill: by("value") }, viz)).toEqual(said);
  });

  it("take a column that is called value as a column where nothing is counted", () => {
    expect(names({ ...plain, fill: by("value"), pointRadiusBy: sized("count") }, { type: "points" })).toEqual([["value", "Value"], ["count", "Count"]]);
  });

  it("are followed by classes in words where the column holds time differences, under the keys they had", () => {
    const delays: FillPaint = { type: "categorical", attribute: "delay", palette: "p", other: ink,
      map: [{ value: "01:30:00", color: ink }, { value: "2 days", color: ink }, { value: "late", color: ink }] };
    const classes = (intervals?: string[]) => legendFor({ ...plain, fill: delays, strokeBy: delays }, undefined, { intervals })!
      .paints.map((paint) => paint.entries.map((entry) => entry.label));
    const worded = ["1 hour 30 minutes", "2 days", "late", "other"];
    expect(classes(["delay"])).toEqual([worded, worded]);
    // A time of day looks the same and stays as it is.
    expect(classes(["another"])[0]).toEqual(["01:30:00", "2 days", "late", "other"]);
    expect(paintLegend(delays, ["delay"])!.entries.map((entry) => entry.label)).toEqual(worded);
    expect(paintLegend(delays, ["delay"])!.entries.map((entry) => entry.key)).toEqual(paintLegend(delays)!.entries.map((entry) => entry.key));
  });

  it("are the app's own for clusters and for lines between two places", () => {
    expect(names(plain, { type: "cluster", radiusPx: 40, color: "fixed", showCounts: true })).toEqual([["Point count", "Point count"]]);
    expect(names(plain, { type: "arc", origin: null, dest: null, height: 1, targetColor: ink })).toEqual([["Origin to destination", "Origin to destination"]]);
  });
});
