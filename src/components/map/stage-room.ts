import type { Corner } from "@/lib/corners";

/**
 * Where the parts that stand over a map go: the one place that knows the size
 * of every one of them. Without it each part was placed alone, by offsets that
 * named the others from memory, and in a small window they lay on each other.
 *
 * Two rules use it. On a screen (`placeParts`) the parts give way to each
 * other, and where nothing would touch, each stands where it always did. In a
 * picture (`pictureFaults`) nothing gives way: it has the sizes and the
 * corners its author picked, and what lies on what is named.
 *
 * Pure, in the stage's own pixels from its top left corner. The hook that
 * measures the parts and hands the places out is `use-stage-room.ts`.
 */

export interface Size { width: number; height: number }
export interface Box { left: number; top: number; right: number; bottom: number }

/** The builder has its buttons at the left, the reader's page at the right,
 * and a published page under the map's name. */
export type StagePage = "builder" | "reader" | "published";

export interface StageParts {
  page: StagePage;
  stage: Size;
  /** The first line a part may stand on, from each side of the stage: further
   * in where the page's own head and panel float over a full-screen map. */
  edges: { left: number; top: number; right: number };
  /** The middle of what is seen of the stage. */
  middle: number;
  /** What an open pane hides of the stage, daylight included, from each side.
   * What stands at that side stays beneath it; the rest keeps clear. */
  covered?: { left?: number; right?: number };
  corner: Corner;
  /** How many buttons the map has. */
  buttons: number;
  /** A published map's name, and under it what is wrong with its layers. */
  heading?: Size | null;
  /** The legend as it would like to be: its longest line wide, whole. At the
   * width of the widgets' column it is `inCards` high. */
  legend?: (Size & { inCards?: number }) | null;
  /** The widgets' column, as high as all its cards. */
  cards?: Size | null;
  /** The timeline, or the line a closed one leaves. */
  strip?: Size | null;
  credit?: Size | null;
  /** The builder's status line under the timeline. */
  pill?: boolean;
  draw?: Size | null;
  /** What the builder and the reader's page say at the top left. `passing`:
   * only a short line that goes by itself, as with every save. Nothing moves
   * for it, and where it has no room of its own it lies over what stands there.
   * `card`: a card among it, which is not to be read word by word. */
  states?: (Size & { passing?: boolean; card?: boolean }) | null;
  /** Lines at the head of the map, each with the line it likes to stand on. */
  heads?: Partial<Record<Head, Size & { top: number }>>;
  /** Lines at the foot of the map, likewise. */
  notes?: Partial<Record<Note, Size & { foot: number }>>;
}

/** That a preview is approximate, and that the basemap did not load. */
export const HEADS = ["preview", "basemap"] as const;
export type Head = (typeof HEADS)[number];
/** A drawn shape that is picked, what a widget could not do, and what is
 * being worked out. */
export const NOTES = ["shape", "hint", "settle"] as const;
export type Note = (typeof NOTES)[number];

/** A stretch across the stage, as distances from its two sides, and where in
 * it the part stands. Distances stay true while a window is being pulled. */
export interface Stretch { start: number; end: number; align: "start" | "center" | "end" }

export interface StagePlaces {
  /** How many buttons stand under each other. */
  rows: number;
  strip: (Stretch & { foot: number }) | null;
  /** The free width at the stage's foot, which the status line keeps to. */
  lane: { start: number; end: number };
  /** The corner it hangs from, how far in it stands from its two sides, and how wide it may be. */
  legend: { inCards: boolean; side: "left" | "right"; across: number; edge: "top" | "bottom"; along: number; width: number } | null;
  cards: { top: number; foot: number } | null;
  credit: { foot: number };
  /** How far the map's name may reach, and how high it and what stands under
   * it may be. */
  heading: { end: number; most: number };
  draw: Stretch | null;
  /** Where the page says things, and how high that may be before it scrolls. */
  states: { start: number; end: number; top: number; most: number };
  heads: Partial<Record<Head, Stretch & { top: number }>>;
  notes: Partial<Record<Note, Stretch & { foot: number }>>;
  /** Each part as it will be drawn. */
  boxes: Partial<Record<PartName, Box>>;
}

export type PartName = "heading" | "buttons" | "strip" | "legend" | "cards" | "credit" | "draw" | "states" | Head | Note;

/** A button of the map, and the gap under it. */
export const BUTTON = 38;
export const BUTTON_GAP = 6;
/** The timeline at its full width, and its height. */
export const FULL_STRIP = 680;
export const STRIP = 112;
/** Between the buttons, or a notice, and what stands beside it. */
const DAYLIGHT = 8;
/** Between cards that stand under each other. */
export const CARD_GAP = 10;
/** Between the widgets and what stands at the map's foot beside them. */
const BESIDE_CARDS = 16;
/** Beside this much daylight a corner may stand on the ground next to the
 * timeline. Generous: a window is pulled faster than a part steps aside. */
const CLEAR = 28;
/** A timeline in less than this takes the stage's whole foot, and the widgets
 * end above it. */
const LEAST_STRIP = 300;
/** A bar for drawing in less than this takes the stage's whole head. */
const LEAST_DRAW = 200;
/** A legend in less than this reads letter by letter: it joins the widgets. */
const LEAST_LEGEND = { width: 180, height: 72 };
/** The map's name, and two lines of what is wrong with its layers. */
const LEAST_HEADING = 110;
/** A line in less than `easy` reads word by word, and none is narrower than its
 * longest word. */
const LINE = { least: 110, easy: 160 };
/** What the builder says needs this much beside the buttons. */
const LEAST_STATES = 120;
/** A card of two lines and its button, as narrow as it can still be read. */
const LEAST_CARD = { width: 240, height: 116 };
/** The credit and the daylight over it, from the credit's foot. */
const CREDIT_ROOM = 30;
/** From a part to the stage's edge. */
const INSET = 16;
/** The builder's status line, over the inset. */
const PILL = 32;

/** Where the parts at a map's foot rest while nothing is in their way. */
const FEET = {
  /** The strip leaves the status line its band. */
  strip: { withPill: 60, alone: 16 },
  legend: { builder: 16, reader: 16, published: 44 },
  credit: { builder: 12, reader: 12, published: 10 },
  creditSide: { builder: 16, reader: 16, published: 12 },
} as const;

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));
const across = (a: Pick<Box, "left" | "right">, b: Pick<Box, "left" | "right">, gap: number) => a.left < b.right + gap && b.left < a.right + gap;
export const touches = (a: Box, b: Box, gap = 0): boolean => across(a, b, gap) && a.top < b.bottom + gap && b.top < a.bottom + gap;

type LegendTry = "edge" | "beside" | "under" | "past" | "cards";

/** The places a legend may take in its corner, the one it always had first. */
function legendTries(parts: StageParts): LegendTry[] {
  const { page, corner, cards } = parts;
  const top = corner.startsWith("top");
  if (corner.endsWith("right")) {
    if (cards) return top ? ["cards"] : ["edge", "cards"];
    return page === "reader" ? (top ? ["beside"] : ["edge", "beside"]) : ["edge"];
  }
  const own: LegendTry[] = page === "reader" ? ["edge"] : !top ? ["edge", "beside"] : page === "published" ? ["under", "beside"] : ["beside"];
  // Past a published map's name and what is wrong with its layers.
  if (parts.heading) own.push("past");
  return cards ? [...own, "cards"] : own;
}

interface Arranged {
  places: StagePlaces;
  /** How much of the legend scrolls out of sight. */
  cut: number;
  /** How high the lines are that found no room to be read in. */
  crowded: number;
}

/** The height that a legend at the left, and what stands at the right, leave
 * under themselves for lines. */
interface Spare { legend: number; cards: number }

/** The parts of a map on a screen, none on another. */
export function placeParts(parts: StageParts): StagePlaces {
  let best = bestOf(parts, { legend: 0, cards: 0 });
  // A line cannot scroll. The legend can, and leaves it the room, and where
  // that is not enough the widgets do too.
  for (let legend = 0, cards = 0, turn = 0; best.crowded > 0 && turn < 4; turn += 1) {
    if (turn % 2 === 0) legend += best.crowded;
    else cards = legend;
    const next = bestOf(parts, { legend, cards });
    if (next.crowded < best.crowded) best = next;
  }
  return best.places;
}

function bestOf(parts: StageParts, spare: Spare): Arranged {
  let best: Arranged | null = null;
  for (const where of parts.legend ? legendTries(parts) : (["edge"] as const)) {
    // The last places are for a legend that has no room of its own: a high one
    // scrolls where it stands before it goes there.
    if ((where === "past" || where === "cards") && best && best.cut < Infinity) break;
    const tried = arrange(parts, where, spare);
    if (!tried) continue;
    if (tried.cut === 0) return tried;
    if (!best || tried.cut < best.cut) best = tried;
  }
  return best!;
}

function arrange(parts: StageParts, where: LegendTry, spare: Spare): Arranged | null {
  const { page, edges, corner, cards, legend, strip } = parts;
  const { width: W, height: H } = parts.stage;
  const atTop = corner.startsWith("top");
  const atRight = corner.endsWith("right");
  const buttonsRight = page === "reader";
  const inCards = where === "cards";
  const boxes: StagePlaces["boxes"] = {};

  // The widgets' column, beside a reader's buttons.
  const rightLine = W - edges.right;
  const cardsRight = rightLine - (buttonsRight ? BUTTON + CARD_GAP : 0);
  const cardsLeft = cardsRight - (cards?.width ?? 0);
  // Beside a pane that leaves less than this nothing can stand clear of it.
  const open = (side: "left" | "right") => { const covers = parts.covered?.[side] ?? 0; return W - covers - INSET >= LEAST_LEGEND.width ? covers : 0; };
  const hidden = { left: open("left"), right: open("right") };
  const laneEnd = Math.min(cards ? cardsLeft - BESIDE_CARDS : rightLine, W - hidden.right);
  const laneStart = laneEnd - hidden.left < LEAST_LEGEND.width ? edges.left : Math.max(edges.left, hidden.left);

  // ---- the credit, before anything lifts it
  const creditFoot = FEET.credit[page];
  const credit = parts.credit ?? { width: 0, height: 0 };
  const creditRight = W - FEET.creditSide[page];
  const creditLeft = creditRight - credit.width;

  // ---- the timeline
  const stripFoot = parts.pill ? FEET.strip.withPill : FEET.strip.alone;
  // A published timeline is a little lower than the one the author sees. What
  // stands on it stands as high on both.
  const overStrip = strip ? stripFoot + Math.max(strip.height, page === "published" ? STRIP : 0) + CARD_GAP : 0;
  // Where the widgets leave it no width, it stands under them.
  const spans = Boolean(strip && cards && !hidden.right && laneEnd - laneStart < LEAST_STRIP);
  let foot = spans ? { start: rightLine - hidden.left < LEAST_STRIP ? edges.left : Math.max(edges.left, hidden.left), end: rightLine } : { start: laneStart, end: laneEnd };
  const legendLeft = !legend ? 0
    : atRight ? 0
    : edges.left + (where === "beside" && !buttonsRight ? BUTTON + DAYLIGHT : 0);
  let stripBox: Box | null = null;
  let stripStretch: Stretch | null = null;
  let grounded = !strip;
  if (strip) {
    const inLane = Boolean(cards) && page !== "published";
    // Beside the widgets it begins past a legend that stands on the ground,
    // where all of it fits there.
    if (inLane && legend && !atRight && !atTop && !inCards) {
      const start = Math.ceil(legendLeft + legend.width + CLEAR);
      if (foot.end - start >= FULL_STRIP) { foot = { ...foot, start }; grounded = true; }
    }
    const wide = Math.min(strip.width, foot.end - foot.start);
    if (inLane || spans) {
      const middle = (foot.start + foot.end) / 2;
      stripBox = { left: middle - wide / 2, right: middle + wide / 2, top: H - stripFoot - strip.height, bottom: H - stripFoot };
      stripStretch = { start: foot.start, end: W - foot.end, align: "center" };
    } else {
      const placed = centred(wide, parts.middle, foot, W);
      stripStretch = placed.stretch;
      stripBox = { ...placed.across, top: H - stripFoot - strip.height, bottom: H - stripFoot };
    }
    boxes.strip = stripBox;
  }

  // ---- the credit, and the legend on it at the lower right
  const loneRight = legend && atRight && !atTop && !inCards ? legend : null;
  const creditMeets = (width: number) => Boolean(stripBox && across(stripBox, { left: creditRight - width, right: creditRight }, CLEAR));
  const creditLifted = !parts.pill && !spans && creditMeets(credit.width)
    || (page === "published" && !cards && Boolean(loneRight) && creditMeets(loneRight!.width));
  const creditAt = creditLifted || (spans && !parts.pill) ? overStrip : creditFoot;
  if (parts.credit) boxes.credit = { left: creditLeft, right: creditRight, top: H - creditAt - credit.height, bottom: H - creditAt };
  const overCredit = creditAt + Math.max(CREDIT_ROOM, credit.height + DAYLIGHT);
  // A published legend stands on its credit as cards stand on each other.
  const legendOnCredit = page === "published" ? creditAt + credit.height + CARD_GAP : overCredit;

  // ---- the map's name
  const headingEnd = cards ? cardsLeft - BESIDE_CARDS
    : legend && atRight && atTop ? rightLine - legend.width - BESIDE_CARDS : rightLine;
  // Under it the buttons need their two columns.
  const twoRows = Math.ceil(parts.buttons / 2) * (BUTTON + BUTTON_GAP) - BUTTON_GAP;
  const headingFloor = Math.min(H - INSET, stripBox && stripBox.left < edges.left + 2 * (BUTTON + BUTTON_GAP) + DAYLIGHT ? stripBox.top - BUTTON_GAP : Infinity);
  const headingMost = Math.max(LEAST_HEADING, headingFloor - twoRows - CARD_GAP - edges.top);
  const heading = parts.heading ? { ...parts.heading, height: Math.min(parts.heading.height, headingMost) } : null;
  const buttonsTop = edges.top + (heading ? heading.height + CARD_GAP : 0);
  if (heading) boxes.heading = { left: edges.left, right: Math.min(edges.left + heading.width, headingEnd), top: edges.top, bottom: edges.top + heading.height };

  // ---- the buttons: one column, or as many as end above what is under them
  let rows = Math.max(1, parts.buttons);
  let buttons: Box | null = null;
  for (let columns = 1; columns <= parts.buttons; columns += 1) {
    rows = Math.ceil(parts.buttons / columns);
    const wide = columns * (BUTTON + BUTTON_GAP) - BUTTON_GAP;
    const left = buttonsRight ? rightLine - wide : edges.left;
    buttons = { left, right: left + wide, top: buttonsTop, bottom: buttonsTop + rows * (BUTTON + BUTTON_GAP) - BUTTON_GAP };
    const floor = Math.min(
      H - (buttonsRight ? overCredit : INSET),
      stripBox && across(buttons, stripBox, DAYLIGHT) ? stripBox.top - BUTTON_GAP : Infinity,
    );
    if (buttons.bottom <= floor) break;
  }
  if (buttons) boxes.buttons = buttons;
  const besideButtons = !buttonsRight && buttons ? buttons.right + DAYLIGHT : edges.left;
  /** Where a part at the head begins: beside a pane that lies over the
   * buttons, where `least` is left there. */
  const headStart = (least: number) => (hidden.left > besideButtons && rightLine - hidden.left >= least ? hidden.left : besideButtons);

  // ---- the bar for drawing
  let draw: Stretch | null = null;
  let headTaken = 0;
  if (parts.draw) {
    // Without a neighbour at the right it leaves the same room there as the
    // buttons take at the left.
    const start = headStart(LEAST_DRAW);
    const mirror = start === besideButtons ? 2 * parts.middle - besideButtons : rightLine;
    const corneredBy = legend && atRight && atTop && !cards ? rightLine - legend.width - BESIDE_CARDS : Infinity;
    let end = Math.min(cards ? cardsLeft - DAYLIGHT : mirror, W - hidden.right);
    if (corneredBy - start >= LEAST_DRAW) end = Math.min(end, corneredBy);
    if (cards && !hidden.right && end - start < LEAST_DRAW) end = rightLine;
    const placed = centred(Math.min(parts.draw.width, end - start), parts.middle, { start, end }, W);
    draw = placed.stretch;
    boxes.draw = { ...placed.across, top: edges.top, bottom: edges.top + parts.draw.height };
    headTaken = boxes.draw.bottom + DAYLIGHT - edges.top;
  }

  // ---- what the page says at the top left
  const statesTop = edges.top + headTaken;
  const leastStates = parts.states?.card ? LEAST_CARD.width : LEAST_STATES;
  let statesStart = headStart(LEAST_STATES);
  const statesMostEnd = Math.min(rightLine, W - hidden.right);
  let statesEnd = Math.min(cards ? laneEnd : rightLine, statesMostEnd);
  if (legend && atRight && atTop && !cards && page === "builder") {
    const end = rightLine - legend.width - DAYLIGHT;
    if (end - statesStart >= leastStates) statesEnd = Math.min(statesEnd, end);
  }
  // Without that beside the widgets they begin under it. Where a pane leaves
  // almost nothing, it goes on under the pane.
  if (statesEnd - statesStart < leastStates) statesEnd = statesMostEnd;
  if (statesEnd - statesStart < LEAST_STATES) statesEnd = rightLine;
  const passing = parts.states?.passing === true;
  // Cards scroll, so they end above what stands at the foot. A reader's legend
  // stands under them as cards stand under each other.
  const underStates = page === "reader" ? CARD_GAP : DAYLIGHT;
  let statesMost = H - 2 * INSET - statesTop;
  const endStates = (at: number) => {
    statesMost = Math.min(statesMost, Math.max(LEAST_CARD.height, at - underStates - statesTop));
    if (boxes.states) boxes.states.bottom = Math.min(boxes.states.bottom, statesTop + statesMost);
  };
  if (parts.states && parts.states.width > 0 && parts.states.height > 0) {
    const wide = page === "reader" ? parts.states.width : Math.min(parts.states.width, statesEnd - statesStart);
    boxes.states = { left: statesStart, right: statesStart + wide, top: statesTop, bottom: statesTop + Math.min(parts.states.height, statesMost) };
    if (stripBox && across(boxes.states, stripBox, DAYLIGHT)) endStates(stripBox.top);
  }

  // ---- the widgets' column, before the legend takes its share of it
  const firstNote = Math.min(...Object.values(parts.notes ?? {}).map((note) => note.foot));
  const roomUnder = (at: number, lines: number) => (lines > 0 ? Math.max(at, Number.isFinite(firstNote) ? firstNote : 0) + lines : at);
  let column: { top: number; bottom: number } | null = null;
  if (cards) {
    const span = { left: cardsLeft, right: cardsRight }, bottom = H - roomUnder(Math.max(overCredit, spans ? overStrip : 0), spare.cards);
    const said = passing ? undefined : boxes.states;
    // Under what the page says, the widgets and a legend among them keep the
    // least they can be read in.
    if (said && across(said, span, DAYLIGHT)) {
      const least = [cards.height, ...(legend && inCards ? [legend.height] : [])].map((height) => Math.min(height, LEAST_LEGEND.height));
      endStates(bottom - least.reduce((sum, height) => sum + height + CARD_GAP, -CARD_GAP));
    }
    const over = [boxes.draw, said].filter((box): box is Box => !!box && across(box, span, DAYLIGHT));
    column = { top: Math.max(edges.top, ...over.map((box) => box.bottom + DAYLIGHT)), bottom };
  }

  // ---- the legend
  let place: StagePlaces["legend"] = null;
  let cut = 0;
  if (legend && inCards && column) {
    const whole = column.bottom - column.top;
    const most = Math.max(whole / 2, whole - cards!.height - CARD_GAP);
    const high = Math.round(Math.min(legend.inCards ?? legend.height, most));
    const box = atTop
      ? { left: cardsLeft, right: cardsRight, top: column.top, bottom: column.top + high }
      : { left: cardsLeft, right: cardsRight, top: column.bottom - high, bottom: column.bottom };
    boxes.legend = box;
    place = {
      inCards: true, side: "right", across: W - cardsRight, edge: atTop ? "top" : "bottom",
      along: atTop ? box.top : H - box.bottom, width: cards!.width,
    };
    column = atTop ? { ...column, top: box.bottom + CARD_GAP } : { ...column, bottom: box.top - CARD_GAP };
  } else if (legend) {
    const room = atRight
      ? { start: edges.left, end: atTop ? rightLine - (where === "beside" ? BUTTON + CARD_GAP : 0) : creditRight - (where === "beside" ? BUTTON + CARD_GAP : 0) }
      : { start: where === "past" ? Math.max(besideButtons, (boxes.heading?.right ?? 0) + DAYLIGHT) : where === "beside" ? besideButtons : edges.left, end: Math.min(cards ? cardsLeft - DAYLIGHT : rightLine, W - hidden.right) };
    const wide = Math.min(legend.width, room.end - room.start);
    if (wide < LEAST_LEGEND.width && cards && !atRight) return null;
    const x = atRight ? { left: room.end - wide, right: room.end } : { left: room.start, right: room.start + wide };
    // What it stands on.
    let floor: number;
    if (atRight && !atTop) {
      const meets = !cards && Boolean(stripBox && across(x, stripBox, CLEAR));
      floor = creditLifted ? legendOnCredit
        : meets || (cards && spans) ? (parts.pill ? overStrip : overStrip + CREDIT_ROOM)
        : legendOnCredit;
      floor = roomUnder(floor, spare.cards);
      // Over the widgets' foot only while all of them fit above it.
      if (cards && column && column.top + cards.height + CARD_GAP + legend.height > H - floor) return null;
    } else {
      const lies = Boolean(stripBox && across(x, stripBox, grounded ? 0 : CLEAR));
      floor = lies ? overStrip : atTop ? (parts.pill ? INSET + PILL + CARD_GAP : INSET) : FEET.legend[page];
      if (boxes.credit && across(x, boxes.credit, DAYLIGHT)) floor = Math.max(floor, overCredit);
      floor = roomUnder(floor, spare.legend);
    }
    // What it stands under, each with its daylight. Its column under a
    // published map's buttons keeps that column's own gap.
    const above: [Box | undefined, number][] = [
      [boxes.heading, CARD_GAP],
      [boxes.buttons, atTop && page === "published" ? CARD_GAP : DAYLIGHT],
      [boxes.draw, DAYLIGHT],
    ];
    let ceiling = edges.top;
    for (const [box, gap] of above) if (box && across(x, box, DAYLIGHT)) ceiling = Math.max(ceiling, box.bottom + gap);
    const least = LEAST_LEGEND.height;
    // What the builder says comes and goes with every edit: beside the legend
    // it takes nothing from it. Without room there it stands over it.
    const said = boxes.states;
    if (said && across(x, said, DAYLIGHT) && (atTop || H - floor - legend.height < said.bottom + DAYLIGHT)) {
      const beside = x.right + DAYLIGHT;
      if (page === "builder" && !atRight && statesEnd - beside >= 2 * LEAST_STATES) {
        statesStart = beside;
        boxes.states = { ...said, left: beside, right: Math.min(beside + parts.states!.width, statesEnd) };
      } else if (!passing) {
        // A legend scrolls too, and each leaves the other the least it needs.
        endStates(H - floor - Math.min(least, legend.height));
        ceiling = Math.max(ceiling, said.bottom + underStates);
      }
    }
    const high = H - floor - ceiling;
    const drawn = Math.min(legend.height, Math.max(high, least));
    cut = high < Math.min(least, legend.height) ? Infinity : Math.max(0, legend.height - high);
    boxes.legend = atTop
      ? { ...x, top: ceiling, bottom: ceiling + drawn }
      : { ...x, top: H - floor - drawn, bottom: H - floor };
    place = {
      inCards: false, side: atRight ? "right" : "left", across: atRight ? W - x.right : x.left,
      edge: atTop ? "top" : "bottom", along: atTop ? ceiling : floor, width: wide,
    };
  }
  if (cards && column) boxes.cards = { left: cardsLeft, right: cardsRight, top: column.top, bottom: Math.min(column.bottom, column.top + cards.height) };

  // ---- a line at the map's head, and those at its foot, each in what is left
  const standing = (but?: PartName) => (Object.entries(boxes) as [PartName, Box][]).filter(([name]) => name !== but && !(passing && name === "states")).map(([, box]) => box);
  let crowded = 0;
  const heads: StagePlaces["heads"] = {};
  for (const name of HEADS) {
    const line = parts.heads?.[name];
    if (!line) continue;
    const room = { start: laneStart, end: Math.min(cards ? cardsLeft - DAYLIGHT : rightLine, W - hidden.right) };
    const found = findRoom(line, parts.middle, room, standing(name), (box) => box.bottom + DAYLIGHT, line.top, line.top, (at) => at + line.height <= H, (at) => at);
    boxes[name] = found.box;
    if (found.crowded) crowded += line.height + DAYLIGHT;
    heads[name] = { ...centred(found.box.right - found.box.left, parts.middle, found.room, W).stretch, top: found.at };
  }
  const notes: StagePlaces["notes"] = {};
  for (const name of NOTES) {
    const note = parts.notes?.[name];
    if (!note) continue;
    const middle = cards && page !== "published" ? (foot.start + foot.end) / 2 : parts.middle;
    // Here the levels count from the stage's foot. Under a short column of
    // widgets there is room too, for a note that has none beside it.
    const search = (end: number) => findRoom(note, middle, { start: laneStart, end }, standing(name), (box) => H - box.top + DAYLIGHT, note.foot, parts.pill ? INSET + PILL : INSET, (at) => H - at - note.height >= edges.top, (at) => H - at - note.height);
    let found = search(laneEnd);
    if (!found.fits) found = search(Math.min(rightLine, W - hidden.right));
    boxes[name] = found.box;
    if (found.crowded) crowded += note.height + DAYLIGHT;
    notes[name] = { ...centred(found.box.right - found.box.left, middle, found.room, W).stretch, foot: found.at };
  }

  return {
    cut,
    crowded,
    places: {
      rows,
      strip: stripStretch && { ...stripStretch, foot: stripFoot },
      lane: { start: foot.start, end: W - foot.end },
      legend: place,
      cards: column && { top: column.top, foot: H - column.bottom },
      credit: { foot: creditAt },
      heading: { end: W - headingEnd, most: headingMost },
      draw,
      states: { start: statesStart, end: W - statesEnd, top: statesTop, most: statesMost },
      heads,
      notes,
      boxes,
    },
  };
}

/** Room for a line: at the level it likes, or the next one past something that
 * stands in its way, as near to the middle as it gets there. A line that fits
 * nowhere breaks in the widest stretch there is, and is `crowded` where that is
 * too narrow to break in. */
function findRoom(size: Size, middle: number, room: { start: number; end: number }, standing: Box[], past: (box: Box) => number, first: number, least: number, inside: (at: number) => boolean, topOf: (at: number) => number): { at: number; room: { start: number; end: number }; box: Box; fits: boolean; crowded: boolean } {
  const others = standing.map(past).filter((at) => at >= least && inside(at)).sort((a, b) => a - b);
  const levels = [first, ...others.filter((at) => at > first), ...others.filter((at) => at < first).reverse()];
  let widest: { at: number; room: { start: number; end: number } } | null = null;
  let best: { at: number; room: { start: number; end: number } } | null = null;
  for (const at of levels) {
    const band = { top: topOf(at), bottom: topOf(at) + size.height };
    const inWay = standing.filter((box) => box.top < band.bottom + DAYLIGHT && band.top < box.bottom + DAYLIGHT).sort((a, b) => a.left - b.left);
    let start = room.start;
    const free: { start: number; end: number }[] = [];
    for (const box of inWay) {
      if (box.left - DAYLIGHT > start) free.push({ start, end: Math.min(box.left - DAYLIGHT, room.end) });
      start = Math.max(start, box.right + DAYLIGHT);
    }
    if (start < room.end) free.push({ start, end: room.end });
    const off = (gap: { start: number; end: number }) => Math.abs(clamp(middle, gap.start + size.width / 2, gap.end - size.width / 2) - middle);
    const fits = free.filter((gap) => gap.end - gap.start >= size.width).sort((a, b) => off(a) - off(b));
    if (fits.length > 0) { best = { at, room: fits[0] }; break; }
    for (const gap of free) if (!widest || gap.end - gap.start > widest.room.end - widest.room.start) widest = { at, room: gap };
  }
  const found = best ?? widest;
  const { at, room: gap } = found ?? { at: first, room };
  const has = gap.end - gap.start;
  const { across: sides } = centred(Math.min(size.width, Math.max(LINE.least, has)), middle, gap, 0);
  return { at, room: gap, fits: best !== null, crowded: !found || has < Math.min(size.width, LINE.easy), box: { ...sides, top: topOf(at), bottom: topOf(at) + size.height } };
}

/** A part `wide` wide in the stage's middle, or as near to it as its room
 * lets it, with the stretch that keeps it there. */
function centred(wide: number, middle: number, room: { start: number; end: number }, W: number): { across: Pick<Box, "left" | "right">; stretch: Stretch } {
  const at = clamp(middle, room.start + wide / 2, Math.max(room.start + wide / 2, room.end - wide / 2));
  const box = { left: at - wide / 2, right: at + wide / 2 };
  if (at === middle) {
    const half = Math.min(middle - room.start, room.end - middle);
    return { across: box, stretch: { start: middle - half, end: W - middle - half, align: "center" } };
  }
  return { across: box, stretch: { start: room.start, end: W - room.end, align: at < middle ? "end" : "start" } };
}

/** The parts of a picture as they are drawn, all in the same pixels. */
export interface PictureParts {
  picture: Box;
  title?: Box | null;
  legend?: Box | null;
  credit?: Box | null;
  /** What is seen of the widgets, and each widget as high as it is. */
  column?: Box | null;
  /** The column a legend stands in, which cuts it. The whole picture without. */
  legendRoom?: Box | null;
  widgets: Box[];
}

// Half a pixel is a rounded edge, not an overlap.
const onto = (a: Box | null | undefined, b: Box | null | undefined): boolean => Boolean(a && b && touches(a, b, -0.5));
/** The widgets as far as their column shows them. */
const seenWidgets = ({ column, widgets }: PictureParts): Box[] =>
  column ? widgets.map((box) => ({ ...box, bottom: Math.min(box.bottom, column.bottom) })).filter((box) => box.bottom > box.top) : widgets;

/** Whether the credit lies on another part instead of the map, where its ink
 * and halo are chosen for the map and not for what is written there. */
export const creditOnPart = (parts: PictureParts): boolean =>
  [parts.title, parts.legend, ...seenWidgets(parts)].some((box) => onto(parts.credit, box));

/** What a reader of the picture would miss, in words for the person who makes
 * it. Empty where every part can be read whole. */
export function pictureFaults(parts: PictureParts): string[] {
  const { picture, title, legend, credit, column, legendRoom, widgets } = parts;
  const out = (box: Box, room: Box) => box.bottom > room.bottom + 1 || box.top < room.top - 1 || box.left < room.left - 1 || box.right > room.right + 1;
  const seen = seenWidgets(parts);
  const faults: [boolean, string][] = [
    [seen.some((box) => onto(legend, box)), "The legend covers the widgets."],
    [seen.some((box) => onto(title, box)), "The title covers the first widget."],
    [onto(title, legend), "The legend covers the title."],
    [widgets.some((box) => out(box, column ?? picture)), "The widgets run out of the picture."],
    [Boolean(legend && out(legend, legendRoom ?? picture)), "The legend runs out of the picture."],
    [onto(credit, title), "The credit lies on the title."],
    [onto(credit, legend), "The credit lies on the legend."],
    [seen.some((box) => onto(credit, box)), "The credit lies on a widget."],
  ];
  return faults.filter(([wrong]) => wrong).map(([, words]) => words);
}
