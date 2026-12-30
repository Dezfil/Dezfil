import { describe, expect, it } from "vitest";
import { layerTrouble } from "./layer-trouble";
import type { ViewData } from "./PublishedView";

/** Which layers the card names, how it names several, and when it says that
 * nothing else is on the map. */

type Layer = ViewData["layers"][number];
const layer = (name: string, code: string | null, rest: Partial<Layer> = {}) => ({
  id: name.toLowerCase(), name, visible: true, legendTitle: null,
  render: code === null ? { layerId: name, ok: true } : { layerId: name, ok: false, error: { code, message: "LINE 1: SELECT secret_col" } }, ...rest,
}) as Layer;
const preparing = { ...layer("Canals", null), render: { layerId: "canals", ok: true, tiles: { state: "building" } } } as Layer;
const view = (layers: Layer[], rest: object = {}) => ({ layers, widgets: [], timeline: null, ...rest }) as unknown as ViewData;
const said = (layers: Layer[], rest?: object, trying = false) => layerTrouble(view(layers, rest), trying)?.entries.map(({ title, text }) => `${title}. ${text}`) ?? null;

const GONE = "Its data may have been changed or removed.", SLOW = "It took too long. Try again in a moment.", DRAWN = layer("Quays", null);

describe("the card on missing layers", () => {
  it.each<[string, Layer[], string[] | null]>([
    ["is not there while every layer is drawn", [DRAWN], null],
    ["is not there while the rest is being prepared", [DRAWN, preparing], null],
    ["names one layer", [DRAWN, layer("Racks", "sql_error")], [`Racks isn’t shown. ${GONE}`]],
    ["names it as its legend does", [DRAWN, layer("Racks", "query_timeout", { legendTitle: "Bike racks" })], [`Bike racks didn’t load. ${SLOW}`]],
    ["names two in one breath", [DRAWN, layer("Racks", "sql_error"), layer("Stations", "sql_error")], [`Racks and Stations aren’t shown. ${GONE}`]],
    ["names two that did not load", [DRAWN, layer("Racks", "query_timeout"), layer("Stations", "query_timeout")], [`Racks and Stations didn’t load. ${SLOW}`]],
    ["names three", [DRAWN, ...["Racks", "Stations", "Roads"].map((name) => layer(name, "sql_error"))], [`Racks, Stations and Roads aren’t shown. ${GONE}`]],
    ["counts the rest of four", [DRAWN, ...["Racks", "Stations", "Roads", "Parks"].map((name) => layer(name, "query_timeout"))], [`Racks, Stations and 2 more didn’t load. ${SLOW}`]],
    ["counts the rest of five", [DRAWN, ...["Racks", "Stations", "Roads", "Parks", "Trees"].map((name) => layer(name, "query_timeout"))], [`Racks, Stations and 3 more didn’t load. ${SLOW}`]],
    ["has an entry for each reason, what can be tried again last",
      [layer("Racks", "query_timeout"), DRAWN, layer("Stations", "sql_error"), layer("Roads", "sql_rejected"), layer("Parks", "tiler_unavailable")],
      [`Stations and Roads aren’t shown. ${GONE}`, "Parks isn’t shown. It has more data than this map can draw.", `Racks didn’t load. ${SLOW}`]],
    ["leaves out a layer that its author hid", [DRAWN, layer("Racks", "sql_error", { visible: false })], null],
  ])("%s", (_, layers, words) => {
    expect(said(layers)).toEqual(words);
  });

  it("offers another try where one can help at least one layer", () => {
    const again = (...codes: string[]) => layerTrouble(view(codes.map((code, i) => layer(`L${i}`, code))), false)?.again;
    expect([again("sql_error"), again("sql_error", "tiler_unavailable"), again("sql_error", "tile_build_failed"), again("anything")]).toEqual([false, false, true, true]);
  });

  it("marks each entry with the layers it is of, and says all of it in one line", () => {
    const trouble = layerTrouble(view([DRAWN, layer("Racks", "sql_error"), layer("Roads", "sql_error"), layer("Parks", "internal")]), false)!;
    expect(trouble.entries.map(({ ids, tone }) => [ids, tone])).toEqual([[["racks", "roads"], "grey"], [["parks"], "red"]]);
    expect(trouble.aloud).toBe(`Racks and Roads aren’t shown. ${GONE} Parks didn’t load. Something went wrong on the server. Try again in a moment.`);
    expect(JSON.stringify(trouble)).not.toContain("secret_col");
  });
});

describe("a layer that the page still asks for by itself", () => {
  const busy = layer("Racks", "query_memory_exceeded");
  it("is not called missing until the tries are over", () => {
    expect(said([DRAWN, busy], {}, true)).toBeNull();
    expect(said([DRAWN, busy], {}, false)).toEqual(["Racks didn’t load. Something went wrong on the server. Try again in a moment."]);
  });
  it("does not hold back the others, which are not all there is", () => {
    expect(said([busy, layer("Stations", "sql_error")], {}, true)).toEqual([`Stations isn’t shown. ${GONE}`]);
  });
});

describe("“Nothing else is on this map.”", () => {
  const NOTHING = "Nothing else is on this map.";
  const card = [{ id: "n", type: "note" }];
  it.each<[string, Layer[], object, boolean]>([
    ["with every layer missing", [layer("Racks", "sql_error")], {}, true],
    ["with a layer that is drawn", [layer("Racks", "sql_error"), DRAWN], {}, false],
    ["with a layer that is being prepared", [layer("Racks", "sql_error"), preparing], {}, false],
    ["with a layer that its author hid", [layer("Racks", "sql_error"), layer("Old", null, { visible: false })], {}, true],
    ["with a card, a note among them", [layer("Racks", "sql_error")], { widgets: card }, false],
    ["with a time strip", [layer("Racks", "sql_error")], { timeline: { layerId: "racks" } }, false],
    ["in a preview that leaves nothing out", [layer("Racks", "sql_error")], { unavailableLayers: [] }, true],
    ["in a preview without a layer that readers may see", [layer("Racks", "sql_error"), layer("Inner", "sql_error")], { unavailableLayers: ["inner"] }, false],
  ])("%s", (_, layers, rest, there) => {
    expect(said(layers, rest)).toEqual([`Racks isn’t shown. ${GONE}${there ? ` ${NOTHING}` : ""}`]);
  });
  it("ends the card once, after its last entry", () => {
    expect(said([layer("Racks", "query_timeout"), layer("Stations", "sql_error")])).toEqual([`Stations isn’t shown. ${GONE}`, `Racks didn’t load. ${SLOW} ${NOTHING}`]);
  });
});
