import type { SmallShape } from "../small-screen";

/**
 * The sums behind the card of a small published page: the heights it rests
 * at, where a pull or a tap takes it, and how the map's buttons are laid
 * out in the room it leaves. All in CSS pixels, none of it reads the page.
 */

/** The card's own distance from the screen's edge. */
export const CARD_MARGIN = 8;
/** The distance of the name, the buttons and the notes from it, and from a
 * card at the side. */
export const EDGE = 12;
/** The handle's height, and the air a card without one has in its place. */
const HANDLE = 28;
const NO_HANDLE = 12;
/** From the card's top edge to the foot of the credit over it: clear of the
 * handle's reach, with the credit's links reaching a finger's height. */
export const CREDIT_GAP = 26;
/** The credit's distance from the foot of the screen where no card is under it. */
export const CREDIT_FOOT = 10;
/** Air under the name, under the buttons, and at the head of the screen. */
const AIR = 10;

/** What the lowest stop shows of a list with no time strip over it. */
const FIRST_LINE = 46;
/** What the first stop shows: of the list alone, and under a time strip. */
const LOOK_IN = 190;
const LOOK_UNDER_STRIP = 72;
/** Two stops closer than this are one: the pull would not be worth it. */
const WORTH_A_PULL = 44;

const BUTTON = 44;
const BUTTON_GAP = 6;

/** Faster than this, in pixels a millisecond, a pull goes to the next stop. */
const QUICK = 0.3;

export interface CardRoom {
  shape: SmallShape;
  /** The page's height. */
  frame: number;
  /** Where the map's name ends. */
  nameBottom: number;
  /** The credit's height. */
  credit: number;
  /** How many buttons the map has. */
  buttons: number;
  /** The time strip's height; 0 without one. */
  strip: number;
  /** The height of the legend and the widget cards, laid out in full. */
  list: number;
}

export interface CardPlan {
  /** The heights the card rests at, lowest first; none without a card. */
  stops: number[];
  /** The stop a visit begins at: the look in, or the lowest one where a look
   * in would lie over the map's buttons. */
  first: number;
  /** Whether the highest stop, and the credit on it, lie over the buttons. */
  over: boolean;
  /** The rows the map's buttons stand in. */
  rows: number;
}

/** Less width than this beside the buttons, and a note there is a column of
 * single words. */
const NOTE_WIDTH = 200;
/** A line of a note with its air. */
const NOTE_LINE = 36;

/** The height of the notes when they stand under the buttons, over the whole
 * width; null where they stay beside them, or no line of them would fit. */
export function notesUnder({ beside, under }: { beside: number; under: number }): number | null {
  const room = Math.floor(under - 2 * AIR);
  return beside - AIR < NOTE_WIDTH && room >= NOTE_LINE ? room : null;
}

function rowsIn(room: number, buttons: number): number {
  for (let columns = 1; columns < buttons; columns++) {
    const rows = Math.ceil(buttons / columns);
    if (rows * (BUTTON + BUTTON_GAP) - BUTTON_GAP <= room) return rows;
  }
  return 1;
}

export function cardPlan({ shape, frame, nameBottom, credit, buttons, strip, list }: CardRoom): CardPlan {
  const buttonsTop = nameBottom + AIR;
  if (strip + list === 0) return { stops: [], first: 0, over: false, rows: rowsIn(frame - CREDIT_FOOT - credit - AIR - buttonsTop, buttons) };

  const low = HANDLE + (strip || FIRST_LINE);
  const whole = HANDLE + strip + list;
  const oneStop = whole - low < WORTH_A_PULL ? whole - HANDLE + NO_HANDLE : null;

  if (shape === "side") {
    const rows = rowsIn(frame - CREDIT_FOOT - credit - AIR - buttonsTop, buttons);
    const stops = oneStop === null ? apart(low, whole, [low, frame - CARD_MARGIN - 12]) : [oneStop];
    return { rows, stops, first: stops.length - 1, over: false };
  }

  /** The card's height that leaves the credit clear of what ends at `y`. */
  const under = (y: number) => frame - CARD_MARGIN - CREDIT_GAP - credit - AIR - y;
  const lookIn = oneStop ?? Math.min(whole, strip ? low + LOOK_UNDER_STRIP : LOOK_IN);
  const rows = rowsIn(under(buttonsTop) - lookIn, buttons);
  if (oneStop !== null) return { rows, stops: [oneStop], first: 0, over: false };
  const buttonsFree = under(buttonsTop + rows * (BUTTON + BUTTON_GAP) - BUTTON_GAP);
  const stops = apart(low, whole, [low, Math.min(lookIn, buttonsFree), buttonsFree, under(nameBottom)]);
  return { rows, stops, first: stops[1] <= buttonsFree ? 1 : 0, over: stops[stops.length - 1] > buttonsFree };
}

/** The wished heights as stops: none under the lowest or over the whole, and
 * of two too close together the higher one. */
function apart(low: number, whole: number, wished: number[]): number[] {
  const stops: number[] = [];
  for (const height of wished.map((h) => Math.round(Math.min(Math.max(h, low), whole))).sort((a, b) => a - b)) {
    if (stops.length > 0 && height - stops[stops.length - 1] < WORTH_A_PULL) stops[stops.length - 1] = height;
    else stops.push(height);
  }
  return stops;
}

/** A tap steps up; from the top it goes back to where a visit begins, or one
 * step down where that is the top. */
export function afterTap(at: number, count: number, first: number): number {
  return at < count - 1 ? at + 1 : Math.max(0, Math.min(first, count - 2));
}

/** How fast the finger was going when it let go: upward, in pixels a
 * millisecond, over its last moments, so that a finger that has stopped
 * throws nothing. */
export function pullSpeed(track: readonly { y: number; t: number }[], now: number): number {
  const recent = track.filter((point) => now - point.t <= 80);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  return (first.y - last.y) / Math.max(1, last.t - first.t);
}

/** Where a card let go at this height rests. `speed` is upward, in pixels a
 * millisecond. */
export function landing(stops: readonly number[], height: number, speed: number): number {
  const last = stops.length - 1;
  if (speed > QUICK) {
    const next = stops.findIndex((stop) => stop > height + 1);
    return next === -1 ? last : next;
  }
  if (speed < -QUICK) return Math.max(0, stops.findLastIndex((stop) => stop < height - 1));
  return stops.reduce((best, stop, i) => (Math.abs(stop - height) < Math.abs(stops[best] - height) ? i : best), 0);
}
