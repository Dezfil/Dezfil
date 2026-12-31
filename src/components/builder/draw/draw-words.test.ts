import { expect, it } from "vitest";
import type { DrawTool } from "./draw-mode";
import { drawHint, selectedHint } from "./draw-words";

/** The one line beside the draw tools, as a person reads it. */

const none = { committedCount: 0, layerName: null };
const shape = (kind: string) => ({ layerId: "l", table: "t", tableId: "t", featureId: "f", kind });
const said = ({ name, text, extra }: ReturnType<typeof drawHint>) => [name, text, ...(extra ? [extra] : [])];

it.each([
  ["hand", ["Hand", "Drag to move the map · scroll to zoom"]],
  ["select", ["Select", "Click a drawn shape · ⌫ deletes it"]],
  ["point", ["Point", "Click to drop points · each click saves a feature"]],
  ["line", ["Line", "Click to place vertices · double-click or Enter finishes", "⌫ removes the last"]],
  ["polygon", ["Polygon", "Click to place vertices · close on the first vertex or double-click", "⌫ removes the last"]],
  ["rectangle", ["Rectangle", "Drag corner to corner"]],
  ["circle", ["Circle", "Drag out from the centre · the radius reads in ground metres"]],
  ["freehand", ["Freehand", "Press and drag · release closes the shape"]],
] as [DrawTool, string[]][])("explains the armed tool: %s", (tool, words) => {
  expect(said(drawHint({ tool, selected: null }, none))).toEqual(words);
});

it.each([
  [0, null, "Pick a tool. This session’s shapes become one layer"],
  // Every shape was undone: the drawing is empty again.
  [0, "Sketch", "Pick a tool. This session’s shapes become one layer"],
  [1, "Sketch", "Sketch · 1 shape · pick a tool to keep drawing"],
  [3, "Sketch 2", "Sketch 2 · 3 shapes · pick a tool to keep drawing"],
])("says what the drawing holds before a tool is picked: %s in %s", (committedCount, layerName, words) => {
  expect(said(drawHint({ tool: null, selected: null }, { committedCount, layerName }))).toEqual(["Draw", words]);
});

it.each([
  ["point", "Point", "selected"],
  ["line", "Line", "selected"],
  ["polygon", "Polygon", "drag a handle to move a vertex"],
  ["rectangle", "Rectangle", "selected"],
  ["circle", "Circle", "selected"],
  ["freehand", "Freehand shape", "drag a handle to move a vertex"],
  ["something new", "Shape", "selected"],
])("names a selected shape, with and without the select tool: %s", (kind, name, text) => {
  const selected = shape(kind);
  const hint = { name, text, extra: "or press ⌫", selected };
  expect(selectedHint(selected)).toEqual(hint);
  for (const tool of ["select", null] as const) expect(drawHint({ tool, selected }, none)).toEqual(hint);
});
