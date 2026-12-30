import { describe, expect, it } from "vitest";
import { defaultStyle } from "@/lib/style/defaults";
import type { LabelStyle } from "@/lib/style/style";
import type { LayerViz } from "@/lib/viz";
import type { RenderedLayer } from "./MapCanvas";
import { hintRows, popupCard } from "./popup-card";

/**
 * What a click on a place says: the layer in small, the place's title, and
 * the rest of its fields.
 */

const black = { r: 0, g: 0, b: 0, a: 1 };
const layer = (over: Partial<RenderedLayer> & { label?: string } = {}): RenderedLayer => {
  const { label, ...more } = over;
  return {
    id: "L", name: "Districts", visible: true, geojson: null, popup: null, tooltip: null,
    style: { ...defaultStyle("POLYGON"), ...(label === undefined ? null : { label: { attribute: label, size: 12, color: black, haloWidth: 0, haloColor: black } as LabelStyle }) },
    ...more,
  };
};
const mitte = { id: 1001, name: "Mitte", also: "Zentrum", population: 397000, per_100k: 243.8, __anchor: [13.4, 52.5] };

describe("a time difference on a place", () => {
  const place = { waited: "1 day 02:00:00", opens: "02:00:00", since: "-01:30:00", note: "3 days", empty: null };
  const timed = (over: Partial<RenderedLayer> = {}) => layer({ intervals: ["waited", "since", "empty"], ...over });
  const rows = [["waited", "Waited", "1 day 2 hours"], ["opens", "Opens", "02:00:00"], ["since", "Since", "-1 hour -30 minutes"], ["note", "Note", "3 days"], ["empty", "Empty", "—"]];

  it.each([["drawn from the answer", false], ["drawn from tiles", true]])("reads in words in the hint and the card, %s, and a time of day stays one", (_how, tiled) => {
    expect(hintRows(timed(), place, tiled)).toEqual(rows);
    expect(popupCard(timed({ popup: ["waited", "since"] }), place, tiled)).toEqual({ layer: null, title: "Districts", rows: [rows[0], rows[2]] });
  });

  it("names the place only where the layer's labels show it, in words too", () => {
    expect(popupCard(timed({ popup: ["waited", "note"] }), place, false)).toMatchObject({ title: "3 days", rows: [rows[0]] });
    expect(popupCard(timed({ popup: ["waited"], label: "waited" } as never), place, false)).toMatchObject({ title: "1 day 2 hours", rows: [] });
  });
});

describe("the title of a pop-up", () => {
  it("is what the layer's labels show, which is not repeated below", () => {
    expect(popupCard(layer({ label: "also" }), mitte, false)).toEqual({
      layer: "Districts", title: "Zentrum",
      rows: [["id", "ID", "1001"], ["name", "Name", "Mitte"], ["population", "Population", "397,000"], ["per_100k", "Per 100k", "243.8"]],
    });
  });

  it("is a label the pop-up's own list leaves out", () => {
    expect(popupCard(layer({ label: "name", popup: ["population"] }), mitte, false)).toEqual({
      layer: "Districts", title: "Mitte", rows: [["population", "Population", "397,000"]],
    });
  });

  it.each([
    ["labels that show a number", { label: "population" }, mitte],
    ["a label that is empty here", { label: "also" }, { ...mitte, also: "  " }],
    ["a label field the answer does not have", { label: "gone" }, mitte],
    ["no labels", {}, mitte],
    ["a day before the first text", {}, { opened: "2024-03-01", closed: "2024-03-01 12:30:00", ...mitte }],
  ])("with %s, is the first text among the card's fields", (_case, over, fields) => {
    expect(popupCard(layer(over), fields, false)?.title).toBe("Mitte");
  });

  it("is no id and no code, though they are text, unless the labels show them", () => {
    const land = { feature_id: "8c5f", country_code: "DE", postcode: "10115", name: "Berlin" };
    expect(popupCard(layer(), land, false)).toEqual({
      layer: "Districts", title: "Berlin", rows: [["feature_id", "Feature ID", "8c5f"], ["country_code", "Country code", "DE"], ["postcode", "Postcode", "10115"]],
    });
    expect(popupCard(layer({ label: "country_code" }), land, false)?.title).toBe("DE");
    expect(popupCard(layer({ popup: ["feature_id", "country_code"] }), land, false)).toEqual({
      layer: null, title: "Districts", rows: [["feature_id", "Feature ID", "8c5f"], ["country_code", "Country code", "DE"]],
    });
  });

  it("is the layer's name for a place without any text, with nothing over it", () => {
    expect(popupCard(layer({ popup: ["population", "id"] }), mitte, false)).toEqual({
      layer: null, title: "Districts", rows: [["population", "Population", "397,000"], ["id", "ID", "1001"]],
    });
  });

  it("stands alone where nothing else is left", () => {
    expect(popupCard(layer({ popup: ["name"] }), mitte, false)).toEqual({ layer: "Districts", title: "Mitte", rows: [] });
  });

  it("is whole, however long", () => {
    const long = "x".repeat(300);
    expect(popupCard(layer({ popup: ["name"] }), { name: long }, false)?.title).toBe(long);
  });

  it("of cells is the layer's name, and their numbers are the legend's short ones", () => {
    const viz: LayerViz = { type: "hexbin", cellKm: 1, aggregate: { fn: "sum", attribute: "people" } } as LayerViz;
    expect(popupCard(layer({ viz }), { value: 123456.789, count: 12345, note: "text" }, false)).toEqual({
      layer: null, title: "Districts", rows: [["value", "Sum of people", "123,000"], ["count", "Count", "12,300"], ["note", "Note", "text"]],
    });
    const counted = { ...viz, aggregate: { fn: "count" } } as LayerViz;
    expect(popupCard(layer({ viz: counted }), { value: 7, count: 7 }, false)?.rows).toEqual([["count", "Count", "7"]]);
  });

  it("stands over the columns' own names where two would read the same", () => {
    const flights = { plate: "EU", occurred_at: "2024-03-01", occurredAt: "2024-03-02", km_run: 12 };
    expect(popupCard(layer(), flights, false)?.rows).toEqual([
      ["occurred_at", "occurred_at", "2024-03-01"], ["occurredAt", "occurredAt", "2024-03-02"], ["km_run", "Km run", "12"],
    ]);
  });

  it("of a single point between clusters does not follow labels nobody sees", () => {
    const viz = { type: "cluster", radiusPx: 40, color: "fixed", showCounts: true } as LayerViz;
    expect(popupCard(layer({ viz, label: "also" }), mitte, false)?.title).toBe("Mitte");
  });
});

describe("a pop-up without fields", () => {
  it("does not open, though the layer has labels", () => {
    expect(popupCard(layer({ label: "name", popup: [] }), mitte, false)).toBeNull();
    expect(popupCard(layer({ label: "name", popup: ["gone"] }), mitte, false)).toBeNull();
    expect(popupCard(layer(), { __anchor: [1, 2], elev: 3 }, false)).toBeNull();
  });

  it("holds no field that a tile only carries for the map", () => {
    expect(popupCard(layer(), { name: "Mitte", layerName: "features" }, true)?.rows).toEqual([]);
  });
});

describe("the hint under the pointer", () => {
  it("lists the hover fields, the label's too, written as in the pop-up", () => {
    expect(hintRows(layer({ label: "name", tooltip: ["name", "population", "also"] }), { ...mitte, also: null }, false)).toEqual([
      ["name", "Name", "Mitte"], ["population", "Population", "397,000"], ["also", "Also", "—"],
    ]);
  });

  it("writes a value by the column's own name, which says that it is a code", () => {
    expect(hintRows(layer(), { osmId: 1234567, osmLength: 1234567 }, false)).toEqual([
      ["osmId", "OSM ID", "1234567"], ["osmLength", "OSM length", "1,234,567"],
    ]);
  });

  it("of a cell says what is counted, and the same count once", () => {
    const viz = { type: "grid", cellKm: 1, aggregate: { fn: "count" } } as LayerViz;
    expect(hintRows(layer({ viz }), { value: 7, count: 7 }, false)).toEqual([["count", "Count", "7"]]);
    // Both are chosen: two equal lines would say less.
    expect(hintRows(layer({ viz, tooltip: ["value", "count"] }), { value: 7, count: 7 }, false)).toEqual([["value", "value", "7"], ["count", "count", "7"]]);
    expect(hintRows(layer(), { value: 7, count: 8 }, false)).toEqual([["value", "Value", "7"], ["count", "Count", "8"]]);
  });

  it("of a cluster says its counts, and of a point between clusters its columns", () => {
    const viz = { type: "cluster", radiusPx: 40, color: { fn: "sum", attribute: "price_eur" }, showCounts: true } as LayerViz;
    expect(hintRows(layer({ viz }), { points: 12, "sum price_eur": 3400 }, false, true)).toEqual([
      ["points", "Count", "12"], ["sum price_eur", "Sum of price eur", "3400"],
    ]);
    expect(hintRows(layer({ viz }), { points: 3, price_eur: 20 }, false)).toEqual([["points", "Points", "3"], ["price_eur", "Price eur", "20"]]);
  });
});
