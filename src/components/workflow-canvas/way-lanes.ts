import type { Box } from "./tile-geometry";
import type { Point } from "./way-search";

/**
 * Sharing a gap between the lines that run through it. Found one by one, ways
 * that take the same gap lie on top of each other; here each gets a lane of
 * its own, 12 apart where there is room and closer where there is not. A
 * piece only ever moves inside the free room around it, so no lane comes
 * nearer to a tile than the way it was.
 */

/** A way by its corners, and what it goes around. The corners are moved. */
export type Routed = { corners: Point[]; boxes: Box[] };

const LANE = 12;
/** Under this two lines read as one, so they may as well share the lane. */
const LEAST = 4;
/** A turn as wide as this is one soft curve, and needs no lane. */
export const SOFT = 80;
const SAME = 0.02;

type Direction = "level" | "upright";

/** One piece of a way: a level run at a height, or an upright one at an x.
 * `from` to `to` is its reach along itself, `low` to `high` the room across. */
type Piece = {
  way: number;
  /** The corner the piece ends at. */
  end: number;
  at: number;
  from: number;
  to: number;
  low: number;
  high: number;
  /** A run at a port's height stays where it is. */
  fixed: boolean;
  /** Where the piece belongs in its gap: along a wall, as the shortest way
   * runs, or around the place it stands at. */
  around: boolean;
};

const overlap = (a: Piece, b: Piece) => a.from < b.to - SAME && a.to > b.from + SAME;

/** Every piece of the ways in one direction, with the free room across it. */
function piecesOf(ways: Routed[], direction: Direction): Piece[] {
  const level = direction === "level";
  const pieces: Piece[] = [];
  ways.forEach(({ corners, boxes }, way) => {
    for (let end = 1; end < corners.length; end++) {
      const [a, b] = [corners[end - 1], corners[end]];
      const at = level ? b.y : b.x;
      // The pieces alternate, starting and ending with a level one.
      if ((end % 2 === 1) !== level) continue;
      const from = level ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
      const to = level ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
      let low = -Infinity;
      let high = Infinity;
      for (const box of boxes) {
        if ((level ? box.right : box.bottom) <= from + SAME || (level ? box.left : box.top) >= to - SAME) continue;
        const near = level ? box.top : box.left;
        const far = level ? box.bottom : box.right;
        if (far <= at + SAME) low = Math.max(low, far);
        if (near >= at - SAME) high = Math.min(high, near);
      }
      pieces.push({ way, end, at, from, to, low, high, fixed: end === 1 || end === corners.length - 1, around: false });
    }
  });
  return pieces;
}

/** Moves a piece to `at`, both its corners with it. */
function move(ways: Routed[], piece: Piece, at: number, direction: Direction) {
  const { corners } = ways[piece.way];
  const axis = direction === "level" ? "y" : "x";
  piece.at = at;
  corners[piece.end][axis] = at;
  corners[piece.end - 1][axis] = at;
}

/** Each piece's lane: the first in the group is innermost, and pieces that do
 * not lie over each other can have the same one. */
function lanesOf(group: Piece[]): Map<Piece, number> {
  const lanes = new Map<Piece, number>();
  for (const piece of group) {
    const taken = new Set(group.filter((other) => lanes.has(other) && other.way !== piece.way && overlap(other, piece)).map((other) => lanes.get(other)!));
    let lane = 0;
    while (taken.has(lane)) lane += 1;
    lanes.set(piece, lane);
  }
  return lanes;
}

/** How far from the wall each of `count` lanes stands, in `room`, keeping
 * away from the runs that cannot move. */
function spots(count: number, room: number, standing: number[]): number[] {
  const inOrder = [...standing].sort((a, b) => a - b);
  const wide: number[] = [];
  let at = 0;
  for (let lane = 0; lane < count; lane++, at += LANE) {
    for (const run of inOrder) if (Math.abs(run - at) < LANE - SAME) at = run + LANE;
    wide.push(at);
  }
  if (wide[count - 1] <= room + SAME) return wide;
  // Too narrow: the room divided evenly, one share left to a run that stands
  // at the wall. Where the shares get too small, the outer lanes are one.
  const first = inOrder.some((run) => Math.abs(run) < LEAST) ? 1 : 0;
  const steps = Math.min(count - 1 + first, Math.floor((room + SAME) / LEAST));
  const step = steps > 0 ? Math.min(LANE, room / steps) : 0;
  return wide.map((_, lane) => Math.min(lane + first, steps) * step);
}

/** Puts the pieces of one direction that lie over each other in one gap into
 * lanes of their own. */
function share(ways: Routed[], pieces: Piece[], direction: Direction) {
  const placed = new Set<Piece>();
  const free = pieces.filter((p) => !p.fixed);
  // Which of two pieces around one place comes first, so that their lines do
  // not cross: a level run by the height it comes from; an upright one by the
  // height it starts at, the lower first on the way down.
  const rank = (p: Piece) => {
    const { corners } = ways[p.way];
    if (direction === "level") return corners[p.end - 2].y;
    const [a, b] = [corners[p.end - 1], corners[p.end]];
    return -a.y * Math.sign(b.y - a.y) * Math.sign(a.x - corners[p.end - 2].x);
  };
  for (const piece of free) {
    if (placed.has(piece)) continue;
    placed.add(piece);
    const group = [piece];
    let low = piece.low;
    let high = piece.high;
    for (let i = 0; i < group.length; i++) {
      for (const other of free) {
        if (placed.has(other) || !overlap(other, group[i]) || Math.abs(other.at - group[i].at) >= LANE * (group.length + 1)) continue;
        // One more joins only while all of them still have a gap in common,
        // each where it stands now: two by two, a gap could close between
        // the first and the last and a lane end up inside a tile.
        const lower = Math.max(low, other.low);
        const upper = Math.min(high, other.high);
        if (upper - lower < -SAME || [...group, other].some((p) => p.at < lower - SAME || p.at > upper + SAME)) continue;
        low = lower;
        high = upper;
        placed.add(other);
        group.push(other);
      }
    }
    const standing = pieces.filter((p) => p.fixed && p.at > low - LANE && p.at < high + LANE && group.some((g) => g.way !== p.way && overlap(g, p)));
    if (group.length === 1 && !standing.some((p) => Math.abs(p.at - piece.at) < LANE - SAME)) continue;

    // The lanes start from the wall the shortest piece hugs or is nearest to.
    // Counted from where that piece happened to stand, two lines were
    // squeezed together beside room for both.
    const around = group.every((p) => p.around);
    const shorter = (a: Piece, b: Piece) => a.to - a.from - (b.to - b.from);
    const shortest = [...group].sort(shorter)[0];
    const fromHigh = !around && Math.abs(high - shortest.at) <= Math.abs(shortest.at - low);
    const wall = fromHigh ? high : low;
    const outward = fromHigh ? -1 : 1;
    group.sort((a, b) => {
      if (around && Math.abs(rank(a) - rank(b)) > SAME) return rank(a) - rank(b);
      const longer = around ? 0 : shorter(a, b);
      // Of two equally long ones the later way is nearer to a wall under it,
      // so that lines into the ports of one step do not cross on their way.
      return Math.abs(longer) > 0.5 ? longer : (a.way - b.way) * outward;
    });
    const lanes = lanesOf(group);
    const room = Math.max(0, high - low);
    const offsets = spots(Math.max(...lanes.values()) + 1, room, around ? [] : standing.map((p) => (p.at - wall) * outward));
    if (around) {
      const width = offsets[offsets.length - 1];
      const from = Math.max(low, Math.min(high - width, piece.at - width / 2));
      for (const p of group) move(ways, p, from + offsets[lanes.get(p)!], direction);
    } else for (const p of group) move(ways, p, wall + outward * offsets[lanes.get(p)!], direction);
  }
}

/**
 * Runs that hug tiles of different heights are in no gap together, and can
 * still lie closer than a lane. Of two such runs one moves away from the
 * other, and those beyond it move along, where the room of each allows it.
 */
function spread(ways: Routed[], direction: Direction): number {
  const pieces = piecesOf(ways, direction);
  let steps = 0;
  const beside = (piece: Piece) => {
    steps += 1;
    return pieces.filter((other) => other.way !== piece.way && overlap(other, piece));
  };
  /** The pieces from the inside out. */
  const outward = (away: 1 | -1) => [...pieces].sort((a, b) => (a.at - b.at) * away);
  /** Where a piece and those beyond it go, so that it can stand at `at`. One
   * sweep outwards: where a piece goes is settled by those inside it before
   * it pushes others, however many ways lead to it. */
  const moved = (first: Piece, at: number, away: 1 | -1): Map<Piece, number> | null => {
    const places = new Map([[first, at]]);
    for (const piece of outward(away)) {
      const to = places.get(piece);
      if (to === undefined) continue;
      if (piece.fixed || to < piece.low || to > piece.high) return null;
      for (const other of beside(piece)) {
        const beyond = (other.at - piece.at) * away;
        if (beyond < -SAME || (other.at - to) * away >= LANE - SAME) continue;
        if (beyond <= SAME) return null;
        const along = to + away * LANE;
        if (!places.has(other) || (along - places.get(other)!) * away > 0) places.set(other, along);
      }
    }
    return places;
  };
  for (const away of [-1, 1] as const) {
    for (const piece of outward(away)) {
      // Where only their soft turns lie over each other they are not beside.
      const near = beside(piece).filter(
        (other) =>
          Math.min(piece.to, other.to) - Math.max(piece.from, other.from) > SOFT &&
          (piece.at - other.at) * away > SAME &&
          Math.abs(piece.at - other.at) < LANE - SAME,
      );
      if (near.length === 0) continue;
      const places = moved(piece, away * (Math.max(...near.map((other) => other.at * away)) + LANE), away);
      if (places) for (const [p, at] of places) move(ways, p, at, direction);
    }
  }
  return steps;
}

/** A line that keeps its curve, by its two ends. */
export type Kept = { start: Point; end: Point };

/** Where a cut last run belongs: around the entry's height with the others,
 * or a side of the level line that runs there, over or under a height. */
type Place = "around" | { side: -1 | 1; of: number };

/**
 * Lines into a step's one entry end at one height, and a way that reaches it
 * early runs along it for long. Two that do would be one line past whatever
 * stands before the step. So their last runs are cut in the last gap: the
 * part before the cut can take a lane, and they come together after it. A
 * line that keeps its curve is at that height all along when it is level;
 * the others then run beside it, each on the side it comes from.
 */
function cutLastRuns(ways: Routed[], kept: Kept[]): Map<Point[], Place> {
  const byEntry = new Map<string, Routed[]>();
  for (const way of ways) {
    const { x, y } = way.corners[way.corners.length - 1];
    byEntry.set(`${x} ${y}`, [...(byEntry.get(`${x} ${y}`) ?? []), way]);
  }
  const cut = new Map<Point[], Place>();
  for (const [entry, together] of byEntry) {
    const level = kept.filter(({ start, end }) => `${end.x} ${end.y}` === entry && Math.abs(start.y - end.y) < LANE);
    if (together.length + level.length < 2) continue;
    const ys = together.flatMap((way) => way.corners.map((c) => c.y));
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    const end = together[0].corners[together[0].corners.length - 1];
    // The step's own box is the first one the entry stands in.
    const edge = Math.min(end.x, ...together[0].boxes.filter((b) => b.left < end.x && b.right > end.x && b.top < end.y && b.bottom > end.y).map((b) => b.left));
    const last = Math.max(-Infinity, ...together[0].boxes.filter((b) => b.right <= edge + SAME && b.bottom > top && b.top < bottom).map((b) => b.right));
    const at = Math.max(edge - SOFT / 2, (last + edge) / 2);
    const early = together.filter(({ corners }) => corners[corners.length - 2].x < at - SOFT / 2);
    if (early.length + level.length < 2) continue;
    const heights = level.flatMap((line) => [line.start.y, line.end.y]);
    for (const { corners } of early) {
      const over = corners[corners.length - 3].y < end.y;
      cut.set(corners, level.length === 0 ? "around" : over ? { side: -1, of: Math.min(...heights) } : { side: 1, of: Math.max(...heights) });
      corners.splice(corners.length - 1, 0, { x: at, y: end.y }, { x: at, y: end.y });
    }
  }
  return cut;
}

/** Puts the runs beside a level line into lanes on one side of it. The one
 * that arrives last is the outermost: it would cross the others on its way
 * further in. */
function besideLevel(ways: Routed[], pieces: Piece[], { side, of }: Exclude<Place, "around">) {
  const room = Math.min(...pieces.map((p) => (side > 0 ? p.high - of : of - p.low)));
  const step = Math.min(LANE, room / pieces.length);
  if (step < LEAST) return;
  [...pieces].sort((a, b) => a.from - b.from).forEach((piece, i) => move(ways, piece, of + side * step * (i + 1), "level"));
}

/**
 * Moves the pieces of the ways into lanes. Their order decides between
 * equals, so it has to come from where the lines stand. `kept` are the lines
 * beside them that keep their curves. The steps it returns count how often
 * a run was looked at to move runs apart.
 */
export function shareGaps(ways: Routed[], kept: Kept[] = []): number {
  const cut = cutLastRuns(ways, kept);
  const levels = piecesOf(ways, "level");
  const beside = new Map<string, { pieces: Piece[]; place: Exclude<Place, "around"> }>();
  for (const piece of levels) {
    const { corners } = ways[piece.way];
    const place = piece.end === corners.length - 3 ? cut.get(corners) : undefined;
    if (place === "around") piece.around = true;
    else if (place) {
      piece.fixed = true;
      const end = corners[corners.length - 1];
      const at = `${end.x} ${end.y} ${place.side}`;
      const { pieces } = beside.get(at) ?? { pieces: [] };
      beside.set(at, { pieces: [...pieces, piece], place });
    }
  }
  for (const { pieces, place } of beside.values()) besideLevel(ways, pieces, place);
  share(ways, levels, "level");
  const steps = spread(ways, "level");
  const uprights: Piece[] = [];
  for (const piece of piecesOf(ways, "upright")) {
    const { corners } = ways[piece.way];
    const goesOn = corners[piece.end - 2].x < piece.at === corners[piece.end + 1].x > piece.at;
    if (goesOn && piece.high - piece.low >= SOFT - SAME) {
      // Room for a soft curve: the middle of the gap, or of the 80 nearest to
      // the way where the gap is wider.
      move(ways, piece, Math.max(piece.low + SOFT / 2, Math.min(piece.high - SOFT / 2, piece.at)), "upright");
      continue;
    }
    if (goesOn) {
      piece.around = true;
      move(ways, piece, (piece.low + piece.high) / 2, "upright");
    } else {
      // A line that turns back: no lane further out than a soft curve reaches.
      piece.low = Math.max(piece.low, piece.at - SOFT / 2);
      piece.high = Math.min(piece.high, piece.at + SOFT / 2);
    }
    uprights.push(piece);
  }
  share(ways, uprights, "upright");
  return steps;
}
