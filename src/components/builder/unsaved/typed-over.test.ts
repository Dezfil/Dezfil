import { beforeEach, expect, it, vi } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { layerPart, type TypedPart } from "../../ui/typed-parts";
import { aLayer, aMap } from "../../testing/a-map";
import { typedOver, withTypedParts } from "./typed-over";

/** A line of the legend is named by its column and its value, and both can
 * hold a point: `fill:zone.code:=2.5` is one line, not a path through four
 * settings. */

let typed: TypedPart[];
vi.mock("../../ui/typed-parts", async (original) => ({ ...(await original<object>()), typedParts: () => typed }));

const LINE = "fill:zone.code:=2.5", OTHER = "fill:zone.code:other";
const map = (legendLabelsByKey: Layer["legendLabelsByKey"]) => aMap({ layers: [aLayer({ id: "roads", name: "Roads", legendLabelsByKey })] });
beforeEach(() => { typed = [{ part: layerPart("roads", `legendLabelsByKey.${LINE}`), label: "Legend label 1, Roads", text: "Mine" }]; });

it("asks for the line that is typed, and for no other", () => {
  expect(typedOver(map({ [OTHER]: "Rest" }), map({ [LINE]: "His", [OTHER]: "Rest" }))).toBe(true);
  expect(typedOver(map({ [OTHER]: "Rest" }), map({ [OTHER]: "His rest" }))).toBe(false);
});

it("shows what is typed at its line, beside the labels the map has", () => {
  const { held, rows } = withTypedParts(map({ [OTHER]: "Rest" }), typed);
  expect([held.layers[0].legendLabelsByKey, rows]).toEqual([{ [OTHER]: "Rest", [LINE]: "Mine" }, []]);
});

it("takes an emptied label away", () => {
  const { held } = withTypedParts(map({ [LINE]: "Old", [OTHER]: "Rest" }), [{ ...typed[0], text: " " }]);
  expect(held.layers[0].legendLabelsByKey).toEqual({ [OTHER]: "Rest" });
});

it("lists the two ends of a range apart, which are one part of the map", () => {
  const ends = ["pop minimum", "pop maximum"].map((label, i) => ({ part: layerPart("roads", "filters"), label, text: `${i + 5}` }));
  const { rows } = withTypedParts(map(null), ends);
  expect(rows.map(({ name, facts }) => [name, ...facts])).toEqual([["Roads: pop minimum", "Typed “5”."], ["Roads: pop maximum", "Typed “6”."]]);
  expect(new Set(rows.map(({ id }) => id)).size).toBe(2);
});
