import type { NodeMember, SourceMember } from "./graph";

/**
 * Where the parts of a tile stand, in canvas units from the tile's own
 * place: its square, its name, its state badge and its ports. The tiles
 * draw from these, a new tile lands by them and a line bends around them,
 * so the three cannot drift apart. The stylesheet holds the badge's and the
 * ports' sizes; a test reads it and compares.
 */

/** A tile's whole width: its name's, which is wider than its square. */
export const TILE_W = 144;

/** The square that carries the icon. */
export const SQUARE = { x: 36, y: 0, w: 72, h: 72 };

/** From the tile's right edge to its square: the library centres a
 * right-side port on that edge, so the port is placed from the right. A left
 * offset there landed it a port's width outside the tile. */
export const SQUARE_RIGHT = TILE_W - (SQUARE.x + SQUARE.w);

/** From the square's foot to the name. */
export const NAME_GAP = 7;
/** The name's two lines, 12px and 11px at 1.5, with 1 between. Counted in
 * full when the text is shorter: a line's shape then depends on no font. */
export const NAME_H = 35.5;

/** The state badge on the square's corner: its size, and how far it reaches
 * past the square's right and top, the square's border taken off. */
export const BADGE = { size: 20, out: 5.5 };

/** The box of a port; the circle drawn in it is smaller. */
export const PORT_BOX = 18;
/** The box of the SQL step's one entry, which draws nothing. */
export const SQL_BOX = 1;
/** From one input port to the next. */
const PORT_STEP = 16;

/** An input port's height, of `count` on the tile. */
export const portTop = (index: number, count: number): number =>
  SQUARE.y + SQUARE.h / 2 + (index - (count - 1) / 2) * PORT_STEP;

/**
 * The library ends a line at the port box's outer edge, and the box is
 * wider than the circle drawn in it, so a line used to stop short of both
 * circles. It runs from beside the source circle to beside the target
 * circle, the arrowhead's tip a hair off it. The SQL step's side has no
 * circle, so a line that lands there keeps the library's point.
 */
export const PORT_INSET = 3;
/**
 * The line ends inside the arrowhead, not at its tip: at the tip the head
 * has narrowed to a point while the stroke is still 1.8 wide, so the last
 * pixels of the line showed beside it. Four in, the head is wider than the
 * stroke and its round cap alike.
 */
export const LINE_INTO_HEAD = 4;

type Point = { x: number; y: number };

/** Where a line leaves a tile that stands at `at`. */
export const lineStart = (at: Point): Point => ({
  x: at.x + SQUARE.x + SQUARE.w + PORT_BOX / 2 - PORT_INSET,
  y: at.y + SQUARE.y + SQUARE.h / 2,
});

/** Where a line ends at a tile that stands at `at`: at one of its ports, or
 * at the SQL step's side. */
export const lineEnd = (at: Point, entry: { index: number; count: number } | "sql"): Point =>
  entry === "sql"
    ? { x: at.x + SQUARE.x - SQL_BOX / 2 - LINE_INTO_HEAD, y: at.y + SQUARE.y + SQUARE.h / 2 }
    : { x: at.x + SQUARE.x - PORT_BOX / 2 + PORT_INSET - LINE_INTO_HEAD, y: at.y + portTop(entry.index, entry.count) };

export type Box = { left: number; top: number; right: number; bottom: number };

/** The parts of a tile a line must not pass through. A step counts its badge
 * whatever its state, so a run moves no line; a table never wears one. */
export function tileParts(kind: NodeMember["kind"] | SourceMember["kind"], at: Point): Box[] {
  const square = { left: at.x + SQUARE.x, top: at.y + SQUARE.y, right: at.x + SQUARE.x + SQUARE.w, bottom: at.y + SQUARE.y + SQUARE.h };
  const name = { left: at.x, top: square.bottom + NAME_GAP, right: at.x + TILE_W, bottom: square.bottom + NAME_GAP + NAME_H };
  if (kind === "source") return [square, name];
  const right = square.right + BADGE.out;
  const top = square.top - BADGE.out;
  return [square, name, { left: right - BADGE.size, top, right, bottom: top + BADGE.size }];
}
