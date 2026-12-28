import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NODE_H, NODE_W } from "./arrange";
import {
  BADGE,
  LINE_INTO_HEAD,
  NAME_GAP,
  NAME_H,
  PORT_BOX,
  PORT_INSET,
  SQL_BOX,
  SQUARE,
  SQUARE_RIGHT,
  TILE_W,
  lineEnd,
  lineStart,
  portTop,
  tileParts,
} from "./tile-geometry";

/**
 * The tile's measures against the live stylesheets: a bent line's ends and
 * its distance from a tile are worked out from these numbers, never
 * measured, so a style that moves without them would start a line beside
 * its port or run it through a badge.
 */

const read = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const CANVAS = read("src/components/workflow-canvas/WorkflowCanvas.module.css");
const GLOBAL = read("src/app/globals.css");

/** A declaration's value in the rule with exactly this selector. */
function value(sheet: string, selector: string, property: string): string {
  for (const [, found, body] of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (found.trim().replace(/\s+/g, " ") !== selector) continue;
    for (const part of body.split(";")) {
      const [name, ...rest] = part.split(":");
      if (name.trim() === property) return rest.join(":").trim();
    }
  }
  throw new Error(`${selector} declares no ${property}`);
}
const px = (text: string) => {
  const found = /^(-?[\d.]+)px/.exec(text);
  if (!found) throw new Error(`${text} is not in px`);
  return Number(found[1]);
};
const token = (name: string) => {
  const found = new RegExp(`${name}:\\s*([^;]+);`).exec(GLOBAL);
  if (!found) throw new Error(`${name} is not declared`);
  return px(found[1].trim());
};

describe("the tile's measures are the stylesheet's", () => {
  it("the badge's size and how far it reaches past the square", () => {
    const border = px(value(CANVAS, ".tBox", "border"));
    expect(px(value(CANVAS, ".tBadge", "width"))).toBe(BADGE.size);
    expect(px(value(CANVAS, ".tBadge", "height"))).toBe(BADGE.size);
    expect(-px(value(CANVAS, ".tBadge", "right")) - border).toBe(BADGE.out);
    expect(-px(value(CANVAS, ".tBadge", "top")) - border).toBe(BADGE.out);
  });

  it("the ports' boxes", () => {
    for (const side of ["width", "height"]) {
      expect(px(value(CANVAS, ".member .port", side))).toBe(PORT_BOX);
      expect(px(value(CANVAS, ".member .sqlSide", side))).toBe(SQL_BOX);
    }
  });

  it("the name's two lines at their full height", () => {
    const lineHeight = Number(value(GLOBAL, "body", "line-height"));
    const gap = px(value(CANVAS, ".tLabel", "gap"));
    expect(value(CANVAS, ".tName", "font-size")).toBe("var(--text-label)");
    expect(value(CANVAS, ".srcName", "font-size")).toBe("var(--text-label)");
    expect(value(CANVAS, ".tOut", "font-size")).toBe("var(--text-meta)");
    expect((token("--text-label") + token("--text-meta")) * lineHeight + gap).toBe(NAME_H);
  });

  it("the tile is the one Arrange lays out", () => {
    expect(TILE_W).toBe(NODE_W);
    // Arrange rounds the height down to a whole unit.
    expect(Math.floor(SQUARE.y + SQUARE.h + NAME_GAP + NAME_H)).toBe(NODE_H);
    expect(SQUARE_RIGHT).toBe(36);
  });
});

describe("where a line meets its tiles", () => {
  const at = { x: 1000, y: 500 };

  it("leaves beside the output's circle, half the tile's square down", () => {
    expect(lineStart(at)).toEqual({ x: 1000 + 108 + PORT_BOX / 2 - PORT_INSET, y: 536 });
  });

  it("ends inside the arrowhead, at the port's own height", () => {
    expect([0, 1, 2].map((i) => portTop(i, 3))).toEqual([20, 36, 52]);
    expect(lineEnd(at, { index: 0, count: 1 })).toEqual({ x: 1000 + 36 - PORT_BOX / 2 + PORT_INSET - LINE_INTO_HEAD, y: 536 });
    expect(lineEnd(at, { index: 1, count: 2 }).y).toBe(544);
    expect(lineEnd(at, "sql")).toEqual({ x: 1031.5, y: 536 });
  });

  it("a step counts its badge, a table has none", () => {
    expect(tileParts("source", at)).toEqual([
      { left: 1036, top: 500, right: 1108, bottom: 572 },
      { left: 1000, top: 579, right: 1144, bottom: 614.5 },
    ]);
    expect(tileParts("node", at)[2]).toEqual({ left: 1093.5, top: 494.5, right: 1113.5, bottom: 514.5 });
  });
});
