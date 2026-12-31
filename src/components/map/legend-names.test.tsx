import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { defaultStyle } from "@/lib/style/defaults";
import type { LayerStyle } from "@/lib/style/style";
import type { LayerViz, LegendAttrs } from "@/lib/viz";
import { HoverFieldsSections } from "../builder/style-panel/HoverFieldsSections";
import { LegendTab } from "../builder/LegendTab";
import { cssRules } from "../testing/css-rules";
import { emptyDraft, nextDraft } from "../builder/widget-editor/draft";
import { WidgetDraftEditor } from "../builder/widget-editor/WidgetDraftEditor";
import { drawnTogether, useTellEnds } from "./drawn-ends";
import { LegendPanel } from "./LegendPanel";

/**
 * What stands beside a layer's title in the legend: a column's name as words
 * where nobody named it, and always the typed name where somebody did. The
 * Legend tab shows the same name in grey, and a list for choosing a column
 * keeps the names that the data has.
 */

// The rows' drag sorting measures laid-out boxes; the rows render without it.
vi.mock("../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => React.ReactNode }) => ids.map((id) => render(id, false)),
}));

const ink = { r: 1, g: 2, b: 3, a: 1 };
const style: LayerStyle = {
  ...defaultStyle("POINT"),
  fill: { type: "categorical", attribute: "depth_class", palette: "p", map: [{ value: "deep_sea", color: ink }], other: ink },
};
const quakes = (over: Partial<Layer> = {}): Layer => ({
  id: "q", mapId: "m", name: "Quakes", sql: "SELECT 1", style, visible: true, tooltip: ["depth_class"], popup: null, publishedFields: null, inLegend: true,
  viz: { type: "points" }, filters: [], legendTitle: null, legendLabels: null, legendAttrs: null, ordinal: 0, createdAt: "", updatedAt: "", ...over,
});
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, "").split(/<[^>]*>/).filter(Boolean);
const legend = (over: Partial<Layer> = {}) => renderToStaticMarkup(<LegendPanel layers={[quakes(over)]} />);
const sized: LayerStyle = { ...style, pointRadiusBy: { attribute: "magnitude", domain: [4, 9], range: [2, 9] } };
const noop = () => {};

describe("the legend's signs and headings", () => {
  const icons: LayerViz = { type: "icon", glyph: "bus" };
  it("show an icon as the icon, in the colors it is drawn in", () => {
    const html = legend({ viz: icons });
    expect([...html.matchAll(/data-legend-icon/g)]).toHaveLength(2);
    expect(html).toMatch(/mask:url\([^)]*bus[^)]*\) center \/ contain no-repeat;background:rgb\(1, 2, 3\)/);
    expect(legend({ viz: icons, style: { ...style, fill: { type: "constant", color: ink } } })).toContain("data-legend-icon");
    expect(legend()).not.toContain("data-legend-icon");
  });

  it("show an icon somebody uploaded as that icon", () => {
    expect(legend({ viz: { ...icons, customSvg: '<svg viewBox="0 0 2 1"><path d="M0 0h2v1z"/></svg>' } })).toContain("mask:url(&quot;data:image/svg+xml");
  });

  it("call the color of an arc a stroke, as the panel does, and the line around a shape an outline", () => {
    const strokeBy: LayerStyle["strokeBy"] = { type: "categorical", attribute: "carrier", palette: "p", map: [{ value: "north", color: ink }], other: ink };
    const both = { ...sized, strokeBy, strokeWidth: 1 };
    const arc: LayerViz = { type: "arc", origin: null, dest: null, height: 1, targetColor: { r: 9, g: 9, b: 9, a: 1 } };
    expect(words(legend({ style: both }))).toEqual(["Quakes", "fill", "Depth class", "deep_sea", "other", "outline", "Carrier", "north", "other", "size", "Magnitude", "4 – 9"]);
    expect(words(legend({ style: { ...both, strokeWidthBy: { attribute: "weight", domain: [1, 2], range: [1, 2] } }, viz: arc })))
      .toEqual(["Quakes", "stroke", "Carrier", "north", "other", "destination", "width", "Weight", "1 – 2"]);
  });

  it("show the colors of clusters in steps, between the numbers that the map beside the legend tells", () => {
    const clusters: LayerViz = { type: "cluster", radiusPx: 40, color: { fn: "count" }, showCounts: true };
    const Beside = drawnTogether(function Beside() {
      const tell = useTellEnds();
      useState(() => tell("q", [2, 1400]));
      return <LegendPanel layers={[quakes({ viz: clusters })]} />;
    });
    expect(words(legend({ viz: clusters }))).toEqual(["Quakes", "color", "Point count", "fewer", "more", "size", "Point count", "fewer – more"]);
    const html = renderToStaticMarkup(<Beside />);
    expect(words(html)).toEqual(["Quakes", "color", "Point count", "2", "1,400", "size", "Point count", "fewer – more"]);
    expect(/data-ramp[^>]*>|gradient[^>]*data-ramp/.test(html)).toBe(true);
  });
});

it("the middle of a scale and its sign stay on one line, also where another face draws the sign", () => {
  expect(cssRules("src/components/map/LegendPanel.module.css").find(({ selector }) => selector === ".rampCenter")!.body).toMatch(/white-space: nowrap/);
});

describe("the legend's names", () => {
  it("are words beside the title, whole on pointing at them, and the values stay", () => {
    expect(words(legend())).toEqual(["Quakes", "Depth class", "deep_sea", "other"]);
    expect(legend()).toContain('title="Depth class"');
  });

  it("are words over each channel where there are several", () => {
    expect(words(legend({ style: sized }))).toEqual(["Quakes", "fill", "Depth class", "deep_sea", "other", "size", "Magnitude", "4 – 9"]);
  });

  it.each<[string, LegendAttrs, string[]]>([
    ["typed", { fill: "depth_class (km)" }, ["Quakes", "depth_class (km)", "deep_sea", "other"]],
    ["hidden", { fill: null }, ["Quakes", "deep_sea", "other"]],
  ])("are never put over one that is %s", (_case, legendAttrs, said) => {
    expect(words(legend({ legendAttrs }))).toEqual(said);
  });

  it.each<[string, LayerViz, string]>([
    ["a heatmap", { type: "heatmap", radiusPx: 30, intensity: 1, weight: null }, "Density"],
    ["clusters", { type: "cluster", radiusPx: 40, color: "fixed", showCounts: true }, "Point count"],
    ["lines between places", { type: "line", origin: null, dest: null, height: 1, targetColor: ink }, "Origin to destination"],
  ])("are the app's own words for %s, with the same capital", (_case, viz, said) => {
    expect(words(legend({ viz }))).toContain(said);
  });
});

describe("the names in the builder", () => {
  it("have the whole width of the card, which was measured for the words alone", () => {
    const rules = cssRules("src/components/map/LegendPanel.module.css"), body = (one: string) => rules.find(({ selector }) => selector.split(/,\s*/).includes(one))!.body;
    // The button that dresses as the words has air at its sides, which its margins take back.
    const air = Number(/padding: 0 (\d+)px/.exec(body(".editable"))![1]);
    expect(body(".editable")).toMatch(new RegExp(`margin: [^;]* -${air}px`));
    for (const one of [".title > .editable", ".constantTitle .editable"]) expect(body(one), one).toContain(`max-width: calc(100% + ${2 * air}px)`);
  });

  it("are in grey in the Legend tab, over nothing typed", () => {
    const tab = (legendAttrs: LegendAttrs | null) => renderToStaticMarkup(
      <LegendTab layers={[quakes({ style: sized, legendAttrs })]} corner={null} legendOrder={null} onCorner={noop} onToggle={noop} onTitle={noop} onLabels={noop}
        onAttrs={noop} onLive={noop} onReorder={noop} onResetOrder={noop} />);
    const field = (html: string, channel: string) => html.match(new RegExp(`<input[^>]*aria-label="${channel} variable name, Quakes"[^>]*>`))?.[0];
    expect(field(tab(null), "fill")).toMatch(/placeholder="Depth class".*value=""|value="".*placeholder="Depth class"/);
    expect(field(tab(null), "size")).toContain('placeholder="Magnitude"');
    expect(field(tab({ fill: "km down" }), "fill")).toContain('value="km down"');
  });

  it("are the data's own wherever a column is chosen", () => {
    const column = { name: "depth_class", type: "VARCHAR", numeric: false, kind: "text" as const };
    const lists = words(renderToStaticMarkup(<HoverFieldsSections layer={quakes()} fields={[column]} onTooltip={noop} onPopup={noop} />));
    expect(lists).toContain("depth_class");
    const draft = nextDraft(emptyDraft(), { type: "category" }, "q");
    const editor = words(renderToStaticMarkup(
      <WidgetDraftEditor draft={draft} valid={false} layers={[quakes()]} categoryFields={[column]} numericFields={[]} fieldsKnown patchDraft={noop} onCancel={noop} save={noop} />));
    expect(editor).toContain("depth_class");
    expect([...lists, ...editor]).not.toContain("Depth class");
  });
});
