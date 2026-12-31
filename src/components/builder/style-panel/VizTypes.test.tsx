import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { ruledOut, whyMissing } from "./viz-types";
import { VizTypes } from "./VizTypes";

/**
 * The type grid: every type with what does not work greyed, or, in a short
 * panel, without the types the layer's data rules out and with the reason.
 */
type Props = ComponentProps<typeof VizTypes>;
const props: Props = { source: "a", type: "points", kind: "point", tooLarge: false, odPossible: false, fieldsKnown: true, short: true, onType: () => {} };
const POINTS = "The other types need points.", PLACES = "Arc and Line need an origin and a destination.";

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let page: HostElement;
beforeEach(() => {
  host = installDomHost();
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });
const show = (over: Partial<Props>) => act(() => root.render(<VizTypes {...props} {...over} />));
/** The tiles by name, a greyed one in brackets. */
const tiles = () => page.querySelectorAll("button").map((tile) => {
  const name = tile.childNodes.filter((node) => (node as HostElement).localName !== "span").map((node) => node.textContent).join("");
  return tile.disabled ? `[${name}]` : name;
});
const why = () => page.querySelector("[data-types-missing]")?.textContent ?? null;

describe("the types of a short panel", () => {
  it.each<[string, Partial<Props>, string[], string | null]>([
    ["points", {}, ["Points", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"], PLACES],
    ["points with two places a row", { odPossible: true }, ["Points", "Arc", "Line", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"], null],
    ["lines", { kind: "line" }, ["Path"], POINTS],
    ["areas", { kind: "polygon" }, ["Polygons"], POINTS],
    ["areas with two places a row", { kind: "polygon", odPossible: true }, ["Polygons", "Arc", "Line"], POINTS],
    ["mixed shapes", { kind: "mixed" }, ["Features"], POINTS],
    // What the number of features alone switches off comes back with a filter: it stays, greyed.
    ["too many points", { tooLarge: true }, ["Points", "[Cluster]", "[Icon]", "Hex bins", "Grid", "[Heatmap]"], PLACES],
    ["too many points with two places a row", { tooLarge: true, odPossible: true },
      ["Points", "[Arc]", "[Line]", "[Cluster]", "[Icon]", "Hex bins", "Grid", "[Heatmap]"], null],
    ["cells of too many points", { tooLarge: true, type: "hexbin", kind: "polygon", odPossible: true },
      ["Points", "[Arc]", "[Line]", "[Cluster]", "[Icon]", "Hex bins", "Grid", "[Heatmap]"], null],
    ["a heatmap of too many points, which could not be drawn", { tooLarge: true, type: "heatmap", kind: null },
      ["Points", "[Cluster]", "[Icon]", "Hex bins", "Grid", "[Heatmap]"], PLACES],
    ["too many areas", { tooLarge: true, kind: "polygon" }, ["Polygons"], POINTS],
    // Cells, clusters and heatmaps draw points, whatever the drawing is made of.
    ["cells", { type: "hexbin", kind: "polygon" }, ["Points", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"], PLACES],
    ["clusters", { type: "cluster" }, ["Points", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"], PLACES],
    ["a heatmap", { type: "heatmap", kind: null }, ["Points", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"], PLACES],
    // The chosen type is always there, even where its places are gone.
    ["arcs whose places are gone", { type: "arc" }, ["Points", "[Arc]", "Cluster", "Icon", "Hex bins", "Grid", "Heatmap"], PLACES],
  ])("of %s", (_what, over, wanted, reason) => {
    show(over);
    expect([tiles(), why()]).toEqual([wanted, reason]);
  });

  it("are all there while the kind of data is not known, and in a full panel always", () => {
    const greyed = ["[Arc]", "[Line]"];
    for (const over of [{ kind: null }, { fieldsKnown: false }, { short: false }] as Partial<Props>[]) {
      show(over);
      expect(tiles(), JSON.stringify(over)).toHaveLength(8);
      expect(tiles(), JSON.stringify(over)).toEqual(expect.arrayContaining(greyed));
      expect(why(), JSON.stringify(over)).toBeNull();
    }
  });

  it("stay as they are while a picked type is being read, and are asked again for another query", () => {
    show({});
    const six = tiles();
    show({ type: "hexbin", kind: null, fieldsKnown: false });
    expect(tiles()).toEqual(six);
    show({ source: "b", kind: null, fieldsKnown: false });
    expect(tiles()).toHaveLength(8);
    show({ tooLarge: true });
    const large = tiles();
    show({ type: "hexbin", kind: null, tooLarge: null });
    expect(tiles()).toEqual(large);
    show({ tooLarge: false });
    expect(tiles()).toEqual(six);
  });

  it("answer a click with the type, and keep the reason on a greyed one", () => {
    const onType = vi.fn();
    show({ tooLarge: true, onType });
    page.querySelectorAll("button").find((tile) => tile.textContent.startsWith("Hex bins"))!.click();
    expect(onType).toHaveBeenCalledExactlyOnceWith("hexbin");
    const cluster = page.querySelectorAll("button").find((tile) => tile.textContent.startsWith("Cluster"))!;
    expect(cluster.getAttribute("data-hint")).toBe("This layer has too many features for clusters. Filter it first, or use hex bins or a grid.");
  });

  it("stand beside the sentence where two columns are left, over it where not", () => {
    const beside = (over: Partial<Props>) => /data-beside="(\d)"/.exec(renderToStaticMarkup(<VizTypes {...props} {...over} />))?.[1];
    // The server renders what is known at once, as the page does.
    expect([beside({ kind: "polygon" }), beside({}), beside({ kind: "polygon", odPossible: true })]).toEqual(["3", "2", undefined]);
  });
});

it("asks what the data rules out type by type, tiles aside", () => {
  expect(ruledOut("point", true, { odPossible: true })).toEqual([]);
  expect(ruledOut("polygon", true, { odPossible: true })).toEqual(["cluster", "icon", "hexbin", "grid", "heatmap"]);
  expect(ruledOut(null, true, { odPossible: true })).toBeNull();
  expect(ruledOut("point", false, {})).toBeNull();
  expect([whyMissing([]), whyMissing(["line"]), whyMissing(["arc", "line", "grid"])]).toEqual([null, PLACES, POINTS]);
});
