import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORNERS } from "@/lib/corners";
import { BUTTON, BUTTON_GAP, creditOnPart, FULL_STRIP, pictureFaults, placeParts, touches, type Box, type PartName, type PictureParts, type Size, type StageParts, type StagePlaces, type Stretch } from "./stage-room";

/** The builder's stage in a window of this size, with nothing on its map but
 * the buttons and the credit: the panel at its left is narrower from 1120
 * down, and the page's head and foot take 76 of the height. */
const builder = (width: number, height: number, more: Partial<StageParts> = {}): StageParts => {
  const stage = { width: width - (width > 1120 ? 438 : 402) - 14, height: height - 76 };
  return { page: "builder", stage, edges: { left: 16, top: 16, right: 16 }, middle: stage.width / 2, corner: "bottom-left", buttons: 8, credit: { width: 198, height: 17 }, pill: true, ...more };
};
const published = (width: number, height: number, more: Partial<StageParts> = {}): StageParts => ({
  page: "published", stage: { width, height }, edges: { left: 16, top: 16, right: 16 }, middle: width / 2, corner: "bottom-left", buttons: 7,
  heading: { width: 182, height: 45 }, credit: { width: 305, height: 22 }, ...more,
});
/** A signed-in reader's page: no panel, the buttons at the right. */
const reader = (width: number, height: number, more: Partial<StageParts> = {}): StageParts => {
  const stage = { width: width - 96, height: height - 76 };
  return { page: "reader", stage, edges: { left: 16, top: 16, right: 16 }, middle: stage.width / 2, corner: "top-left", buttons: 6, credit: { width: 198, height: 17 }, ...more };
};
/** The timeline as wide as its window lets it be. */
const timeline = (width: number) => ({ width: Math.min(680, width - 220), height: 112 });
const legend = { width: 214, height: 223 };
const five = { width: 248, height: 723 };
const bar = { width: 432, height: 74 };

const round = (box: Box | undefined) => box && [box.left, box.top, box.right, box.bottom].map(Math.round);
const touching = ({ boxes }: StagePlaces): string[] => {
  const all = Object.entries(boxes) as [PartName, Box][];
  return all.flatMap(([a, one], i) => all.slice(i + 1).filter(([, other]) => touches(one, other, -0.5)).map(([b]) => `${a} and ${b}`));
};
const outside = ({ boxes }: StagePlaces, { stage }: StageParts): string[] => (Object.entries(boxes) as [PartName, Box][])
  .filter(([, b]) => b.left < 0 || b.top < 0 || b.right > stage.width || b.bottom > stage.height).map(([name]) => name);

describe("in a large window each part stands where it always did", () => {
  const H = 824;
  it.each([
    ["the lower left, over a timeline beside the widgets", builder(1440, 900, { legend, cards: five, strip: timeline(1440), draw: bar }), {
      legend: [16, H - 182 - 223, 230, H - 182], strip: [22, H - 172, 702, H - 60], cards: [724, 16, 972, 739], credit: [774, H - 29, 972, H - 12], draw: [278, 16, 710, 90], buttons: [16, 16, 54, 362],
    }],
    ["the lower left on the ground, with no timeline", builder(1440, 900, { legend }), { legend: [16, H - 16 - 223, 230, H - 16] }],
    ["the upper left, beside the buttons", builder(1440, 900, { corner: "top-left", legend, strip: timeline(1440) }), { legend: [62, 16, 276, 239], strip: [154, H - 172, 834, H - 60] }],
    ["the upper right, without widgets", builder(1440, 900, { corner: "top-right", legend, draw: bar }), { legend: [758, 16, 972, 239], draw: [278, 16, 710, 90] }],
    ["the lower right, without widgets", builder(1440, 900, { corner: "bottom-right", legend, strip: timeline(1440) }), { legend: [758, H - 182 - 223, 972, H - 182] }],
    ["the lower right, under one widget", builder(1440, 900, { corner: "bottom-right", legend, cards: { width: 248, height: 110 }, strip: timeline(1440) }), { legend: [758, H - 42 - 223, 972, H - 42], cards: [724, 16, 972, 126] }],
    ["a map without its status line", builder(1440, 900, { corner: "bottom-right", legend, strip: timeline(1440), pill: false }), {
      strip: [154, H - 128, 834, H - 16], credit: [774, H - 138 - 17, 972, H - 138], legend: [758, H - 168 - 223, 972, H - 168],
    }],
    ["a published map", published(1440, 900, { legend, cards: five, strip: timeline(1440) }), {
      heading: [16, 16, 198, 61], buttons: [16, 71, 54, 373], legend: [16, 900 - 44 - 223, 230, 900 - 44], strip: [380, 900 - 128, 1060, 900 - 16], cards: [1176, 16, 1424, 739], credit: [1123, 900 - 32, 1428, 900 - 10],
    }],
    ["a published map's legend under its buttons", published(1440, 900, { corner: "top-left", legend, strip: timeline(1440) }), { legend: [16, 383, 230, 606] }],
    ["a published map's legend on its credit", published(1440, 900, { corner: "bottom-right", legend }), { legend: [1214, 900 - 42 - 223, 1428, 900 - 42] }],
    ["a reader's page", reader(1440, 900, { legend, cards: { width: 248, height: 300 }, states: { width: 420, height: 60 } }), {
      states: [16, 16, 436, 76], legend: [16, 86, 230, 309], cards: [1032, 16, 1280, 316], buttons: [1290, 16, 1328, 274],
    }],
  ])("%s", (_, parts, places) => {
    const { boxes } = placeParts(parts);
    for (const [name, box] of Object.entries(places)) expect(round(boxes[name as PartName]), name).toEqual(box);
    expect(touching(placeParts(parts))).toEqual([]);
  });

  it("begins a timeline past a legend it leaves on the ground, where the whole of it fits there", () => {
    const { boxes, strip } = placeParts(builder(1920, 1080, { legend, cards: five, strip: timeline(1920) }));
    // 16 px from the edge, 214 wide, and 28 of daylight.
    expect(strip!.start).toBe(258);
    expect(boxes.legend!.bottom).toBe(1080 - 76 - 16);
    expect(boxes.strip!.right - boxes.strip!.left).toBe(680);
  });
});

describe("in a small window the parts give way", () => {
  it("stands the legend beside the buttons where it would lie under them", () => {
    const places = placeParts(builder(1280, 720, { legend, cards: five, strip: timeline(1280), draw: bar }));
    expect(round(places.boxes.legend)).toEqual([62, 239, 276, 462]);
    expect(places.rows).toBe(8);
  });

  it("keeps the timeline inside a map without widgets", () => {
    expect(round(placeParts(builder(1024, 768, { strip: timeline(1024) })).boxes.strip)).toEqual([16, 520, 592, 632]);
  });

  it("gives the timeline the whole foot where the widgets leave it no width", () => {
    const places = placeParts(builder(820, 1180, { legend, cards: five, strip: timeline(820) }));
    expect(round(places.boxes.strip)).toEqual([16, 932, 388, 1044]);
    expect(places.boxes.cards!.bottom).toBeLessThanOrEqual(922);
    // No width is left beside the widgets for the legend either.
    expect(places.legend).toMatchObject({ inCards: true, edge: "bottom", width: 248 });
  });

  it("breaks the bar for drawing before it lies on a card", () => {
    const places = placeParts(builder(1024, 768, { cards: five, draw: { width: 274, height: 118 } }));
    expect(round(places.boxes.draw)).toEqual([62, 16, 336, 134]);
    // Its room is what decides, not its width in the room it had before.
    expect(places.draw).toEqual({ start: 62, end: 272, align: "end" });
  });

  it("slides the bar for drawing no further than it has to", () => {
    // 828 wide: the middle is 414, and the widgets begin at 564.
    expect(round(placeParts(builder(1280, 720, { cards: five, draw: bar })).boxes.draw)).toEqual([124, 16, 556, 90]);
  });

  it("breaks the buttons into columns before they lie on the timeline", () => {
    const low = (height: number, more: Partial<StageParts> = {}) => placeParts(builder(1280, height, { cards: five, strip: timeline(1280), ...more })).rows;
    expect([616, 615, 440, 438].map((height) => low(height))).toEqual([8, 4, 4, 3]);
    // The published page has its map's name over them.
    expect(placeParts(published(900, 480, { strip: timeline(900), cards: five })).rows).toBe(4);
    expect(placeParts(published(900, 720, { strip: timeline(900), cards: five })).rows).toBe(7);
    // Where the timeline ends before them, they stay as they are.
    expect(placeParts(builder(1440, 500, { strip: timeline(1440) })).rows).toBe(8);
  });

  it.each([
    ["top-right", { edge: "top", along: 16 }],
    ["bottom-right", { edge: "bottom", along: 42 }],
  ] as const)("keeps a legend in its %s corner of the widgets' column", (corner, stands) => {
    const places = placeParts(builder(1280, 720, { corner, legend, cards: five }));
    expect(places.legend).toMatchObject({ inCards: true, width: 248, ...stands });
    const { legend: at, cards } = places.boxes;
    expect(at!.bottom - at!.top).toBe(223);
    expect(corner === "top-right" ? cards!.top - at!.bottom : at!.top - cards!.bottom).toBe(10);
    expect(Math.max(at!.bottom, cards!.bottom)).toBeLessThanOrEqual(644 - 42);
  });

  it("leaves a tall legend half of that column, and more where the cards leave it", () => {
    const tall = { width: 240, height: 900 };
    const high = (cards: number) => { const { legend: box } = placeParts(builder(1280, 720, { corner: "top-right", legend: tall, cards: { width: 248, height: cards } })).boxes; return box!.bottom - box!.top; };
    expect([high(723), high(110)]).toEqual([293, 466]);
  });

  it("lets what is wrong with a published map's layers push no button off the page", () => {
    const places = placeParts(published(900, 480, { heading: { width: 340, height: 400 }, strip: timeline(900), cards: five }));
    expect(round(places.boxes.heading)).toEqual([16, 16, 356, 166]);
    expect([places.heading.most, places.rows, Math.round(places.boxes.buttons!.bottom)]).toEqual([150, 4, 346]);
  });

  it("scrolls a legend that is higher than its room", () => {
    const places = placeParts(builder(1280, 720, { legend: { width: 240, height: 900 }, strip: timeline(1280) }));
    expect(round(places.boxes.legend)).toEqual([62, 16, 302, 462]);
    expect(places.legend).toMatchObject({ edge: "bottom", along: 182 });
  });

  it("ends the widgets over the credit, also where that stands on the timeline", () => {
    const foot = (parts: StageParts) => placeParts(parts).cards!.foot;
    expect(foot(builder(1280, 720, { cards: five }))).toBe(42);
    expect(foot(published(1280, 720, { cards: five }))).toBe(40);
    const low = placeParts(published(900, 480, { cards: five, strip: timeline(900) }));
    expect([low.cards!.foot, low.credit.foot]).toEqual([168, 138]);
  });

  it("stands what the builder says, and a line about the basemap, under the bar for drawing", () => {
    const places = placeParts(builder(1280, 720, { cards: five, draw: bar, states: { width: 300, height: 120 }, heads: { basemap: { width: 260, height: 28, top: 12 } } }));
    expect(round(places.boxes.states)).toEqual([62, 98, 362, 218]);
    expect(places.boxes.basemap!.top).toBe(226);
  });

  it("says beside a legend what the builder has to say, and what stays over it where that has no room", () => {
    const said = (width: number, corner: StageParts["corner"], cards: StageParts["cards"] = null) => {
      const { boxes } = placeParts(builder(width, 720, { corner, legend: { width: 240, height: 900 }, cards, states: { width: 300, height: 34 } }));
      return [boxes.states!.left, boxes.legend!.top];
    };
    expect([said(1280, "top-left"), said(1280, "bottom-left")]).toEqual([[310, 16], [310, 16]]);
    expect([said(1024, "top-left", five), said(1024, "bottom-left", five)]).toEqual([[62, 58], [62, 58]]);
  });

  it("moves nothing for the short line that comes and goes with every save", () => {
    const saving = { width: 90, height: 34, passing: true };
    for (const [width, height] of [[820, 1180], [1024, 700], [1024, 768], [1280, 720]]) for (const corner of CORNERS) for (const cards of [null, five]) for (const draw of [null, bar]) {
      const parts = { corner, cards, draw, legend: { width: 240, height: 900 }, strip: timeline(width), heads: { basemap: { width: 260, height: 28, top: 12 } } };
      const { states, ...rest } = placeParts(builder(width, height, { ...parts, states: saving })).boxes;
      expect(rest, `${width} × ${height} ${corner}`).toEqual(placeParts(builder(width, height, parts)).boxes);
      expect(states!.right - states!.left).toBe(90);
    }
    // Where it has room beside the legend, it still stands there.
    expect(placeParts(builder(1280, 720, { corner: "top-left", legend, states: saving })).boxes.states!.left).toBe(284);
  });

  it("scrolls a high legend beside the buttons before it takes room from the widgets", () => {
    const places = placeParts(builder(1024, 768, { legend: { width: 240, height: 900 }, cards: five, strip: timeline(1024) }));
    expect(round(places.boxes.legend)).toEqual([62, 16, 302, 510]);
  });

  it("keeps clear of a pane that lies over the map, and leaves what it hides", () => {
    const parts = { legend, cards: five, strip: timeline(1024), draw: { width: 192, height: 200 } };
    const places = placeParts(builder(1024, 768, { ...parts, covered: { right: 354 } }));
    for (const name of ["legend", "strip", "draw"] as const) expect(places.boxes[name]!.right, name).toBeLessThanOrEqual(254);
    // A pane that hides all but a strip of the map moves nothing.
    expect(placeParts(builder(820, 1180, { ...parts, covered: { right: 354 } })).boxes).toEqual(placeParts(builder(820, 1180, parts)).boxes);
    expect(places.boxes.cards).toEqual(placeParts(builder(1024, 768, { ...parts, draw: null })).boxes.cards);
  });

  it("starts the bar for drawing and what the builder says beside a pane at the left, where they have room there", () => {
    const over = { covered: { left: 354 }, draw: { width: 238, height: 118 }, states: { width: 200, height: 34 } };
    const alone = placeParts(builder(1024, 768, over)).boxes;
    expect([round(alone.draw), round(alone.states)]).toEqual([[354, 16, 592, 134], [354, 142, 554, 176]]);
    // The widgets leave nothing beside the pane: they begin under both.
    const { draw, states, cards } = placeParts(builder(1024, 768, { ...over, cards: five })).boxes;
    expect([draw!.left, states!.left, cards!.top]).toEqual([354, 354, 184]);
  });

  it("gives a card a width to be read in: over the widgets where there is none beside them", () => {
    // Drawing beside a docked Assistant in a window 1280 wide.
    const stage = { width: 474, height: 644 }, card = { width: 400, height: 126, card: true };
    const parts = builder(1280, 720, { stage, middle: 237, draw: { width: 396, height: 116 }, states: card, cards: five, legend, strip: { width: 442, height: 112 }, corner: "top-left" });
    const places = placeParts(parts), { states, cards, draw } = places.boxes;
    expect(touching(places)).toEqual([]);
    expect(states!.right - states!.left).toBeGreaterThanOrEqual(240);
    expect([states!.top, cards!.top]).toEqual([draw!.bottom + 8, expect.any(Number)]);
    expect(cards!.top).toBeGreaterThanOrEqual(states!.bottom + 8);
    // A line of a few words stays beside them.
    const said = placeParts({ ...parts, states: { width: 110, height: 34 } }).boxes;
    expect(said.states!.right).toBeLessThan(said.cards!.left);
    // Under a pane that lies over the map no card is of use.
    const over = placeParts(builder(1024, 768, { covered: { right: 354 }, states: card, cards: five })).boxes;
    expect(over.states!.right).toBeLessThanOrEqual(1024 - 402 - 14 - 354);
  });

  it("moves nothing for a pane that hides all but a strip of the map", () => {
    const small = { draw: { width: 238, height: 118 }, states: { width: 200, height: 34 } };
    expect(placeParts(builder(820, 1180, { ...small, covered: { left: 354 } })).boxes).toEqual(placeParts(builder(820, 1180, small)).boxes);
  });
});

it("reckons with the sizes the stylesheets draw", () => {
  const sheet = (file: string) => readFileSync(`src/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const buttons = sheet("components/map/StageStack.module.css");
  expect(buttons).toContain(`width: ${BUTTON}px;\n  height: ${BUTTON}px;`);
  expect(buttons).toMatch(new RegExp(`\\.stageStack \\{[^}]*gap: ${BUTTON_GAP}px;`));
  expect(buttons).toContain(`repeat(var(--button-rows), ${BUTTON}px)`);
  expect(sheet("components/map/TimelineBar.module.css")).toContain(`width: min(${FULL_STRIP}px,`);
  expect(sheet("app/globals.css")).toContain(`--cards-width: ${five.width}px;`);
});

describe("no two parts touch", () => {
  /** A line's words where they have this much room: broken, they are higher. */
  const broken = (whole: Size, room: Stretch | undefined, width: number) => {
    const wide = room ? width - room.start - room.end : Infinity;
    return wide >= whole.width ? whole : { width: whole.width, height: whole.height + 18 * (Math.ceil(whole.width / wide) - 1) };
  };
  const line = { basemap: { width: 300, height: 28, top: 12 } };
  const notes = { settle: { width: 120, height: 28, foot: 182 }, hint: { width: 220, height: 28, foot: 56 } };
  // The builder's longest line about a drawn shape that is picked.
  const shape = { shape: { width: 460, height: 38, foot: 52 } };
  const states = { width: 300, height: 34 }, failed = { width: 340, height: 300 };
  // A card that waits for an answer, and one that lists what a reload drops.
  const card = { width: 400, height: 116, card: true }, listed = { width: 400, height: 260, card: true };
  const wide: Partial<StageParts> = { covered: { right: 354 } }, tools: Partial<StageParts> = { covered: { left: 354 } };
  type More = [string, Partial<StageParts>, from?: number];
  /** What else may stand over the map, alone and together. All five lines at
   * once are more than a low window under 1180 has room for, and so are two
   * cards on a reader's page under 900. */
  const more: Record<StageParts["page"], More[]> = {
    builder: [
      ["alone", {}], ["drawing", { draw: bar }], ["a basemap that failed", { heads: line }], ["notes", { notes }], ["a drawn shape", { notes: shape }], ["a message", { states }],
      ["the Assistant", wide], ["Tools", tools], ["drawing beside the Assistant", { ...wide, draw: bar }], ["drawing beside Tools", { ...tools, draw: bar }],
      ["a drawn shape beside the Assistant", { ...wide, notes: shape }],
      ["drawing, a message and a failed basemap", { draw: bar, states, heads: line }],
      ["a card", { states: card }], ["a card with a list", { states: listed }], ["drawing and a card", { draw: bar, states: card }], ["drawing and a card with a list", { draw: bar, states: listed }],
      ["a card and a failed basemap", { states: card, heads: line }], ["a drawn shape and a card", { notes: shape, states: card }],
      ["a card beside the Assistant", { ...wide, states: card }], ["a card beside Tools", { ...tools, states: card }], ["drawing and a card beside the Assistant", { ...wide, draw: bar, states: card }],
      ["a drawn shape, a message, notes and a failed basemap", { notes: { ...shape, ...notes }, states, heads: line }, 1180],
    ],
    reader: [["alone", {}], ["a basemap that failed", { heads: line }], ["notes", { notes }], ["a message", { states }], ["a message, notes and a failed basemap", { states, notes, heads: line }],
      ["a card", { states: { width: 420, height: 116 } }], ["two cards", { states: { width: 420, height: 240 } }, 900], ["two cards and a failed basemap", { states: { width: 420, height: 240 }, heads: line }, 900]],
    published: [
      ["alone", {}], ["a basemap that failed", { heads: line }], ["notes", { notes }], ["layers that failed", { heading: failed }],
      ["a credit with room for the coordinates", { credit: { width: 431, height: 22 } }],
      ["layers that failed, notes, a failed basemap and the coordinates", { heading: failed, notes, heads: line, credit: { width: 431, height: 22 } }],
    ],
  };
  const pages: [string, (width: number, height: number, more?: Partial<StageParts>) => StageParts, number[], number[]][] = [
    ["in the builder", builder, [820, 1000, 1024, 1121, 1180, 1280, 1366, 1440, 1600, 1920], [640, 700, 720, 768, 800, 900, 1080]],
    ["on a reader's page", reader, [560, 700, 780, 900, 1024, 1280, 1440, 1920], [560, 700, 768, 900, 1080]],
    ["on a published page", published, [640, 700, 820, 900, 1000, 1024, 1280, 1440, 1920], [480, 520, 600, 720, 768, 900, 1080]],
  ];
  it.each(pages)("%s, whatever stands there", (_, page, widths, heights) => {
    const faults: string[] = [];
    let seen = 0;
    for (const width of widths) for (const height of heights) for (const corner of CORNERS) for (const credit of [undefined, { width: 120, height: 17 }])
      for (const lh of [60, 223, 420, 900]) for (const cards of [null, 110, 500, 1300]) for (const foot of [null, timeline(width), { width: 480, height: 40 }])
        for (const [name, extra, from = 0] of more[page(width, height).page]) {
          if (width < from) continue;
          const base = page(width, height);
          const parts: StageParts = { ...base, corner, legend: { width: 240, height: lh }, cards: cards ? { width: 248, height: cards } : null, strip: foot, ...(credit ? { credit } : {}), ...extra };
          // The bar is as wide as its room, and higher the narrower that is. So
          // are the notes, which are placed again once their words are broken.
          if (parts.draw) {
            const room = placeParts(parts).draw!, wide = Math.min(432, parts.stage.width - room.start - room.end);
            parts.draw = { width: wide, height: wide >= 432 ? 74 : wide >= 255 ? 118 : 162 };
          }
          let places = placeParts(parts);
          // So is a card. It comes to rest.
          let rests = !parts.states || parts.states.height === states.height;
          for (let again = 0, whole = parts.states!; again < 6 && !rests; again += 1) {
            const { start, end } = places.states, wide = page === reader ? Math.min(whole.width, Math.max(width - 388, 300)) : Math.min(whole.width, parts.stage.width - start - end);
            const now = { ...whole, width: wide, height: Math.round((whole.height * whole.width) / wide) };
            rests = now.width === parts.states!.width && now.height === parts.states!.height;
            parts.states = now;
            places = placeParts(parts);
          }
          if (!rests) faults.push(`${width} × ${height} ${corner} legend ${lh} cards ${cards} strip ${foot?.height} ${name}: does not rest`);
          for (let again = 0; again < 4 && parts.notes?.shape; again += 1) {
            const now = broken(shape.shape, places.notes.shape, parts.stage.width);
            if (now.height === parts.notes.shape.height) break;
            places = placeParts({ ...parts, notes: { ...parts.notes, shape: { ...shape.shape, ...now } } });
            parts.notes = { ...parts.notes, shape: { ...shape.shape, ...now } };
          }
          seen += 1;
          // A pane hides what stands at its side: the rest is to stay clear of
          // it, and of each other.
          const { covered = {} } = parts, W = base.stage.width, all = Object.entries(places.boxes) as [PartName, Box][];
          const roomy = W >= 550;
          const under = all.filter(([part, box]) => roomy && (covered.right
            ? !["cards", "credit"].includes(part) && !(part === "legend" && (places.legend!.inCards || corner.endsWith("right"))) && box.right > W - covered.right
            : covered.left ? !["buttons", "legend", "cards"].includes(part) && box.left < covered.left && !(part === "strip" && W - covered.left - (cards ? 280 : 16) < 180) : false));
          const wrong = [...under.map(([part]) => `${part} under the pane`), ...touching(places), ...outside(places, parts).map((part) => `${part} outside`)];
          if (wrong.length > 0) faults.push(`${width} × ${height} ${corner} legend ${lh} cards ${cards} strip ${foot?.height} ${name}: ${wrong.join(", ")}`);
        }
    expect(seen).toBeGreaterThan(10_000);
    expect(faults.slice(0, 12), `${faults.length} of ${seen}`).toEqual([]);
  });
});

describe("in a picture nothing gives way, and what lies on what is named", () => {
  const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
  /** A square picture with everything in its own place. */
  const whole: PictureParts = {
    picture: box(0, 0, 600, 600), column: box(340, 12, 588, 588),
    title: box(12, 12, 300, 44), legend: box(12, 400, 226, 588), credit: box(400, 570, 590, 592),
    widgets: [box(340, 12, 588, 200), box(340, 210, 588, 500)],
  };
  it.each<[string, Partial<PictureParts>, string[]]>([
    ["nothing", {}, []],
    ["an edge that only meets", { title: box(12, 12, 340, 44) }, []],
    ["a legend over the widgets", { legend: box(12, 300, 380, 588) }, ["The legend covers the widgets."]],
    ["a long title", { title: box(12, 12, 372, 44) }, ["The title covers the first widget."]],
    ["a tall legend under the title", { legend: box(12, 30, 226, 588) }, ["The legend covers the title."]],
    ["widgets under the picture's foot", { widgets: [box(340, 12, 588, 200), box(340, 210, 588, 700)] }, ["The widgets run out of the picture.", "The credit lies on a widget."]],
    // The rest of that column is the legend's, so nothing lies on it.
    ["widgets cut by a legend under them", { column: box(340, 12, 588, 380), legend: box(340, 390, 588, 560) }, ["The widgets run out of the picture."]],
    ["a legend higher than the picture", { legend: box(12, -80, 226, 588), title: null }, ["The legend runs out of the picture."]],
    ["the credit on the legend", { credit: box(200, 570, 390, 592) }, ["The credit lies on the legend."]],
    ["a long title that reaches the credit", { credit: box(280, 8, 330, 30) }, ["The credit lies on the title."]],
    ["the parts that are off", { title: null, legend: null, credit: null, column: null, widgets: [] }, []],
  ])("%s", (_, more, words) => {
    expect(pictureFaults({ ...whole, ...more })).toEqual(words);
  });

  it("says that a legend is cut by the column it stands in", () => {
    const column = box(400, 12, 588, 580), legend = box(400, 12, 588, 586);
    expect(pictureFaults({ picture: whole.picture, widgets: [], legend })).toEqual([]);
    expect(pictureFaults({ picture: whole.picture, widgets: [], legend, legendRoom: column })).toEqual(["The legend runs out of the picture."]);
  });

  it("knows when the credit has no map of its own to stand on", () => {
    expect(creditOnPart(whole)).toBe(false);
    expect(creditOnPart({ ...whole, credit: null })).toBe(false);
    expect(creditOnPart({ ...whole, legend: box(12, 380, 420, 588) })).toBe(true);
    expect(creditOnPart({ ...whole, widgets: [box(340, 12, 588, 580)] })).toBe(true);
    expect(creditOnPart({ ...whole, column: box(340, 12, 588, 500), widgets: [box(340, 12, 588, 580)] }), "a widget is not there where its column cuts it").toBe(false);
  });

  it("names every one of them", () => {
    expect(pictureFaults({ ...whole, title: box(12, 12, 372, 420), legend: box(12, 380, 420, 588), credit: box(300, 570, 590, 592) }))
      .toEqual(["The legend covers the widgets.", "The title covers the first widget.", "The legend covers the title.", "The credit lies on the legend."]);
  });
});
