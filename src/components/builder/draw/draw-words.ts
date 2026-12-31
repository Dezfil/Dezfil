import type { DrawModeState, DrawSelection, DrawTool } from "./draw-mode";

/**
 * The words that go with drawing: the armed tool and its gestures, what
 * the drawing holds so far, or the drawn shape that is selected.
 */

export interface DrawHint {
  name: string;
  text: string;
  /** What stands last, in quiet ink. */
  extra?: string;
  /** The drawn shape these words are about, which can be deleted. */
  selected?: DrawSelection;
}

const TOOL_WORDS: Record<DrawTool, DrawHint> = {
  hand: { name: "Hand", text: "Drag to move the map · scroll to zoom" },
  select: { name: "Select", text: "Click a drawn shape · ⌫ deletes it" },
  point: {
    name: "Point",
    text: "Click to drop points · each click saves a feature",
  },
  line: {
    name: "Line",
    text: "Click to place vertices · double-click or Enter finishes",
    extra: "⌫ removes the last",
  },
  polygon: {
    name: "Polygon",
    text: "Click to place vertices · close on the first vertex or double-click",
    extra: "⌫ removes the last",
  },
  rectangle: { name: "Rectangle", text: "Drag corner to corner" },
  circle: {
    name: "Circle",
    text: "Drag out from the centre · the radius reads in ground metres",
  },
  freehand: {
    name: "Freehand",
    text: "Press and drag · release closes the shape",
  },
};

const KIND_NAMES: Record<string, string> = {
  point: "Point",
  line: "Line",
  polygon: "Polygon",
  rectangle: "Rectangle",
  circle: "Circle",
  freehand: "Freehand shape",
};

/** A selected shape: its kind, and how to move it where it has handles. On a
 * map that takes no changes it is only selected. */
export function selectedHint(selected: DrawSelection, waits: string | null = null): DrawHint {
  const movable = selected.kind === "polygon" || selected.kind === "freehand";
  const name = KIND_NAMES[selected.kind] ?? "Shape";
  if (waits !== null) return { name, text: "selected", selected };
  return {
    name,
    text: movable ? "drag a handle to move a vertex" : "selected",
    extra: "or press ⌫",
    selected,
  };
}

/** The line under the tools while drawing is on. */
export function drawHint(
  { tool, selected }: Pick<DrawModeState, "tool" | "selected">,
  { committedCount, layerName }: { committedCount: number; layerName: string | null },
): DrawHint {
  if (selected && (tool === null || tool === "select")) return selectedHint(selected);
  if (tool) return TOOL_WORDS[tool];
  if (committedCount > 0 && layerName) {
    const shapes = committedCount === 1 ? "shape" : "shapes";
    return {
      name: "Draw",
      text: `${layerName} · ${committedCount} ${shapes} · pick a tool to keep drawing`,
    };
  }
  return {
    name: "Draw",
    text: "Pick a tool. This session’s shapes become one layer",
  };
}
