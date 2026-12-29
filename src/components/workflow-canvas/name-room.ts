import { NAME_GAP, SQUARE, TILE_W } from "./tile-geometry";
import { FAR_ZOOM, NAME_REACH, leastText } from "./view";

/**
 * How much room each tile has for its words, from where the tiles stand. Words
 * keep their size on the screen as the canvas shrinks, so the room for them
 * gets less: a name ends before the one beside it begins, before a tile that
 * stands in its way, and not far outside the graph, where the column of buttons
 * or the screen's edge is. Pure, in the canvas's own units.
 */

export interface NameRoom {
  /** The widest a line may be; 0 where not even a letter fits. */
  width: number;
  /** How many lines fit above the next tile below, never less than one. */
  lines: number;
}

export type Place = { id: string; x: number; y: number };
export type Edges = { left: number; right: number };

/** The two sizes of a tile's words at zoom 1, the stylesheet's own. */
export const NAME_TEXT = 12;
export const UNDER_TEXT = 11;
/** Free between two names side by side, and before a tile, on the screen. */
const APART = 8;
/** Under this width on the screen there is no room for a letter and the dots. */
const LEAST = 24;
/** A line's own air, which may lie on the tile below, on the screen. */
const SLACK = 3;
/** A tile this far to the side stands beside another's words; a nearer one
 * stands under them. */
const BESIDE = SQUARE.w * 1.5;

export function nameRooms(tiles: readonly Place[], graph: Edges, zoom: number): Map<string, NameRoom> {
  const px = 1 / zoom;
  const first = 1.5 * Math.max(NAME_TEXT, leastText(zoom));
  const next = 1.5 * Math.max(UNDER_TEXT, leastText(zoom)) + 1;
  const tall = zoom < FAR_ZOOM ? first : first + next;
  const rooms = new Map<string, NameRoom>();
  for (const a of tiles) {
    const top = a.y + SQUARE.y + SQUARE.h + NAME_GAP;
    const middle = a.x + TILE_W / 2;
    let width = 2 * (Math.min(middle - graph.left, graph.right - middle) + NAME_REACH * px);
    let below = Infinity;
    for (const b of tiles) {
      if (b === a) continue;
      const aside = Math.abs(b.x - a.x);
      const square = b.y + SQUARE.y;
      if (Math.abs(b.y - a.y) < tall) width = Math.min(width, aside - APART * px);
      if (aside >= BESIDE) {
        if (square < top + tall && square + SQUARE.h > top) width = Math.min(width, 2 * (aside - SQUARE.w / 2 - APART * px));
      } else if (b.y > a.y) below = Math.min(below, square - top);
    }
    const lines = below === Infinity ? Infinity : Math.max(1, 1 + Math.floor((below + SLACK * px - first) / next));
    rooms.set(a.id, { width: width * zoom < LEAST ? 0 : width, lines });
  }
  return rooms;
}

/** Whether a line is wider than its room, near enough: a letter is 0.6 of its
 * size wide in the code face, and no wider in the reading face. */
export const spills = (text: string, size: number, zoom: number, room: number): boolean =>
  text.length * 0.6 * Math.max(size, leastText(zoom)) > room;
