import { expect, it } from "vitest";
import { cssRules } from "../testing/css-rules";

/** What is pulled lies on top of all it is pulled over: the widgets, the map's
 * buttons, the bar for drawing and the marks of the corners. */
it("holds a legend that is pulled over every part of the map, and marks no words on the way", () => {
  const layer = (body = "") => Number(/z-index: (\d+)/.exec(body)?.[1] ?? 0);
  const map = cssRules("src/components/builder/MapBuilder.module.css"), widgets = cssRules("src/components/widgets/Widgets.module.css"), draw = cssRules("src/components/builder/draw/draw.module.css");
  const held = map.find(({ selector }) => selector === '.overlayCorner:has([data-dragging="true"])')?.body;
  const over = [".stageAnchor", ".overlayCorner", ".timelineDock", ".previewBadge", ".mapCredit", ".dropZones"].map((name) => map.find(({ selector }) => selector === name)!.body);
  for (const { body } of [...over.map((body) => ({ body })), ...widgets, ...draw]) expect(layer(held)).toBeGreaterThan(layer(body));
  // A press that begins on it selects nothing, there or in the parts it passes.
  expect(cssRules("src/components/builder/CornerDrag.module.css").find(({ selector }) => selector === ".wrap")!.body).toMatch(/[^-]user-select: none/);
});
