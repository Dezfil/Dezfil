import { expect, it } from "vitest";
import { aLayer, aMap } from "../../testing/a-map";
import { layerPart } from "../../ui/typed-parts";
import { withTypedParts } from "./typed-over";

/** Typed text on its way into the list of what is not saved. That the page
 * stops for it, field by field, `typed-parts.test.tsx` holds. */
const SLOW = "fill:speed.max:=12.5", FAST = "fill:speed.max:=80";
const typed = (part: string, text: string) => ({ part, label: "Legend label 1, Roads", text });
const labels = (held: Parameters<typeof withTypedParts>[0], text: string) => {
  const { held: map, rows } = withTypedParts(held, [typed(layerPart("roads", `legendLabelsByKey.${SLOW}`), text)]);
  expect(rows).toEqual([]);
  return map.layers[0].legendLabelsByKey;
};

it("puts a typed legend label on its line, also where the line's key has points", () => {
  const map = aMap({ layers: [aLayer({ id: "roads", name: "Roads", legendLabelsByKey: { [SLOW]: "Slow", [FAST]: "Fast" } })] });
  expect(labels(map, " Walking pace ")).toEqual({ [SLOW]: "Walking pace", [FAST]: "Fast" });
  // Emptied, the line has its automatic text again.
  expect(labels(map, " ")).toEqual({ [FAST]: "Fast" });
});

it("tells a number as it was typed, for its field has not been left", () => {
  const map = aMap({ layers: [aLayer({ id: "roads", name: "Roads" })] });
  const { held, rows } = withTypedParts(map, [typed(layerPart("roads", "viz.cellKm"), "3 km")]);
  expect(held).toBe(map);
  expect(rows).toMatchObject([{ layerId: "roads", facts: ["Typed “3 km”."], copy: "3 km" }]);
});
