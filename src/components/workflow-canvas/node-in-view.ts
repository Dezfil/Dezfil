/**
 * Where the canvas goes so that the chosen node stands beside its panel, and
 * how it finds its way back. Sideways only, at the zoom the person has. Pure:
 * the page measures, asks here, and moves (use-canvas-view.ts).
 */

/** A viewport as the canvas library has it. */
export interface View {
  x: number;
  y: number;
  zoom: number;
}

/** A width on the screen. */
export interface Span {
  left: number;
  right: number;
}

const wide = (s: Span) => s.right - s.left;

/**
 * How far to move so that the tile stands free: 0 where it does already, else
 * just enough, its words with it. Words too wide for the space leave the tile
 * alone to be shown, and a tile too wide for it stands at the space's left.
 */
export function sidewaysBy(tile: Span, words: Span, free: Span): number {
  const whole = [words, tile].find((s) => wide(s) <= wide(free));
  if (!whole) return free.left - tile.left;
  if (whole.right > free.right) return free.right - whole.right;
  return Math.max(0, free.left - whole.left);
}

const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;
const within = (v: number, a: number, b: number) => v >= Math.min(a, b) - 0.5 && v <= Math.max(a, b) + 0.5;
const sameZoom = (a: View, b: View) => Math.abs(a.zoom - b.zoom) <= 0.0005;
export const sameView = (a: View, b: View) => sameZoom(a, b) && near(a.x, b.x) && near(a.y, b.y);

/** A move takes a moment longer than its time on a busy machine. */
const LATE_MS = 200;

/**
 * The page's own move while it is under way. What asks for the next one in
 * that time starts from where the canvas is going, not from where it has got
 * to: a node chosen from the results is centred and brought beside its panel
 * in one move. A person who takes hold of the canvas ends it.
 */
export class Glide {
  private going: { from: View; to: View; until: number } | null = null;

  start(from: View, to: View, ms: number, now: number) {
    this.going = ms > 0 ? { from, to, until: now + ms + LATE_MS } : null;
  }

  /** Where the canvas is going, or stands. */
  heading(at: View, now: number): View {
    const g = this.going;
    if (g && now <= g.until && sameZoom(at, g.to) && within(at.x, g.from.x, g.to.x) && within(at.y, g.from.y, g.to.y)) return g.to;
    this.going = null;
    return at;
  }

  /** A person took hold: it is over where it stands. Answers where it was
   * going, or null where it was not under way any more. */
  stop(at: View, now: number): View | null {
    const to = this.heading(at, now);
    this.going = null;
    return sameView(to, at) ? null : to;
  }
}

/**
 * The moves made for an open panel. They end where the first one began, unless
 * the person moved or zoomed the canvas in between: then it stays theirs.
 */
export class PanelMoves {
  /** Where the canvas stood before the first move. */
  private home: View | null = null;
  /** Where the last move put it. */
  private put: View | null = null;
  private theirs = false;

  /**
   * The move for the node just chosen, or null to stay. `by` is how far a node
   * has to go from a given view. `freed` says that something beside the canvas
   * went away and left more room: what was moved for it is taken back.
   */
  follow(at: View, by: (from: View) => number, freed = false): View | null {
    if (this.put && !sameView(at, this.put)) this.theirs = true;
    const from = freed && this.home && !this.theirs ? this.home : at;
    const to = { ...from, x: from.x + by(from) };
    if (sameView(to, at)) return null;
    this.home ??= at;
    this.put = to;
    return to;
  }

  /** The panel closed: the way back, or null to stay. */
  close(at: View): View | null {
    const { home, put, theirs } = this;
    this.home = this.put = null;
    this.theirs = false;
    return home && put && !theirs && sameView(at, put) && !sameView(at, home) ? home : null;
  }

  /** The page's move to `to` was held up on its way. A hand on the canvas has
   * not moved it yet: from here on the canvas is where the page put it. */
  heldUp(at: View, to: View) {
    if (this.put && sameView(this.put, to)) this.put = at;
  }

  /** The frame moved under the canvas, and the view with it so that every tile
   * stays where it is: nobody moved anything. */
  carried(dx: number, dy: number) {
    const carry = (v: View | null) => v && { ...v, x: v.x + dx, y: v.y + dy };
    this.home = carry(this.home);
    this.put = carry(this.put);
  }
}
