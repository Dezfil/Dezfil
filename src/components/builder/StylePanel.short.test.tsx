import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { defaultViz, type LayerViz } from "@/lib/viz";
import { closePrivateState } from "../auth/private-state";
import { aLayer } from "../testing/a-map";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import type { LayerRenderData } from "./render-data";
import { StylePanel } from "./StylePanel";

/**
 * The whole panel of a layer with short layer settings on, and off: which
 * sections there are, which are open, and what the closed ones say.
 */
let page: ReturnType<typeof mountForm>;
beforeEach(() => {
  page = mountForm();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    styling: [{ name: "name", type: "VARCHAR", numeric: false, kind: "text" }], filterable: [], geometryColumns: ["geometry"],
  })));
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

const called = (element: HostElement): string => element.childNodes
  .map((node) => node instanceof HostElement ? (node.getAttribute("aria-hidden") === "true" ? "" : called(node)) : node.textContent).join("");
const render = (geometryType: LayerRenderData["geometryType"], over: Partial<LayerRenderData> = {}): LayerRenderData =>
  ({ layerId: "collisions", ok: true, mode: "inline", featureCount: 3, geometryType, geojson: { type: "FeatureCollection", features: geometryType === null ? []
    : [{ type: "Feature", properties: {}, geometry: { type: { POINT: "Point", LINESTRING: "LineString", POLYGON: "Polygon", MIXED: "Point" }[geometryType as string] } }] }, ...over }) as unknown as LayerRenderData;
async function open(layer: Partial<Layer>, drawn: LayerRenderData | undefined, mode: "full" | "short") {
  if (mode === "short") page.document.documentElement.setAttribute("data-look-layerpanel", "short");
  const nothing = () => {};
  await page.render(<StylePanel layer={aLayer({ style: { ...aLayer().style, strokeWidth: 1.2 }, ...layer })} render={drawn} onStyle={nothing}
    onTooltip={nothing} onPopup={nothing} onViz={nothing} onFilters={async () => true} />);
  await page.settle();
}
/** The sections in order, an open one with a plus. */
const sections = () => page.all("section").map((section) => section.querySelector("button")!)
  .map((head) => `${head.getAttribute("aria-expanded") === "true" ? "+" : ""}${called(head)}`);
const REST = ["Filters, None", "Tooltip, Automatic", "Pop-up, Automatic"];

describe("a layer's settings, short", () => {
  it.each<[string, LayerViz["type"], LayerRenderData, string[]]>([
    ["points", "points", render("POINT"), ["+Visualization", "+Fill", "Outline, Single color, 1.2", "Label, None", ...REST]],
    ["lines", "points", render("LINESTRING"), ["+Visualization", "+Stroke", "Label, None", ...REST]],
    ["areas", "points", render("POLYGON"), ["+Visualization", "+Fill", "Outline, Single color, 1.2", "Label, None", ...REST]],
    ["mixed shapes", "points", render("MIXED"), ["+Visualization", "+Fill", "Outline, Single color, 1.2", "Label, None", ...REST]],
    ["cells", "hexbin", render("POLYGON"), ["+Visualization", "+Fill", "Outline, Single color, 1.2", "Label, None", ...REST]],
    ["clusters", "cluster", render("POINT"), ["+Visualization", "Label, None", ...REST]],
    ["icons", "icon", render("POINT"), ["+Visualization", "+Fill", "Label, None", ...REST]],
    ["arcs", "arc", render("LINESTRING"), ["+Visualization", "+Stroke", "Label, None", ...REST]],
    ["arcs without their two places yet", "arc", render(null, { ok: false }), ["+Visualization", "Fill, None", "+Outline", "Label, None", ...REST]],
    ["a heatmap", "heatmap", render("POINT"), ["+Visualization", "Filters, None"]],
    ["points from tiles", "points", render("POINT", { mode: "tiled", geojson: undefined }),
      ["+Visualization", "+Fill", "Outline, Single color, 1.2", "Label, None", ...REST]],
  ])("of %s", async (_what, type, drawn, wanted) => {
    await open({ viz: defaultViz(type) }, drawn, "short");
    expect(sections()).toEqual(wanted);
  });

  it("say what the type draws of a look, and not what is kept for another", async () => {
    const look = { ...aLayer().style, strokeWidth: 1.2, label: { attribute: "name", size: 12 } } as Layer["style"];
    const said = async (viz: LayerViz, drawn: LayerRenderData, over: Partial<Layer["style"]> = {}) => {
      await open({ viz, style: { ...look, ...over } }, drawn, "short");
      return sections().filter((name) => /^(Fill|Outline|Label)/.test(name));
    };
    expect(await said(defaultViz("points"), render("POINT"))).toEqual(["Outline, Single color, 1.2", "Label, name, 12"]);
    expect(await said(defaultViz("cluster"), render("POINT"))).toEqual(["Label, None"]);
    expect(await said(defaultViz("icon"), render("POINT"))).toEqual(["Label, name, 12"]);
    expect(await said(defaultViz("arc"), render("LINESTRING"))).toEqual(["Label, name, 12"]);
    const raised = { ...defaultViz("grid"), elevation: { aggregate: { fn: "count" }, height: 3000 } } as LayerViz;
    expect(await said(raised, render("POLYGON"))).toEqual(["Outline, Off in 3D", "Label, On, 12"]);
    const heightBy = { attribute: "year", domain: [0, 1], range: [0, 3000] } as Layer["style"]["heightBy"];
    expect(await said(defaultViz("points"), render("POLYGON"), { heightBy })).toEqual(["Outline, Off in 3D", "Label, name, 12"]);
    // Points do not rise by a height that areas left behind.
    expect(await said(defaultViz("points"), render("POINT"), { heightBy })).toEqual(["Outline, Single color, 1.2", "Label, name, 12"]);
  });

  it("say what is set, and stop saying it when the section is opened", async () => {
    await open({ filters: [{ field: "name", kind: "values", values: ["a"] }, { field: "year", kind: "range", min: 1, max: 2 }], tooltip: ["name"], popup: [] },
      render("POINT"), "short");
    expect(sections().slice(-3)).toEqual(["Filters, 2 filters, name, year", "Tooltip, 1 field", "Pop-up, None"]);
    await page.press(page.all("button").find((button) => button.textContent.startsWith("Filters"))!);
    expect(sections().at(-3)).toBe("+Filters");
  });

  it("are as they always were for whoever did not ask, every type and every section there and open", async () => {
    await open({}, render("POLYGON"), "full");
    expect(sections()).toEqual(["+Visualization", "+Fill", "+Outline", "+Label", "+Filters", "+Tooltip", "+Pop-up"]);
    expect(page.all("button").map((button) => button.childNodes.map((node) => (node as HostElement).localName === "span" ? "" : node.textContent).join(""))
      .filter((name) => ["Polygons", "Arc", "Line", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"].includes(name))).toHaveLength(8);
    expect(page.all("[data-types-missing]")).toEqual([]);
  });

  it("leave out the types an area cannot be, and say why", async () => {
    await open({}, render("POLYGON"), "short");
    expect(page.one("[data-types-missing]").textContent).toBe("The other types need points.");
  });
});
