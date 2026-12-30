import { describe, expect, it } from "vitest";
import { afterTap, cardPlan, landing, pullSpeed, type CardRoom, notesUnder } from "./card-stops";

/**
 * The card at the foot of a small published page: how high it may stand,
 * where it rests after a pull, and how many rows the map's buttons take in
 * the room it leaves.
 */

const PHONE: CardRoom = { shape: "foot", frame: 844, nameBottom: 56, credit: 22, buttons: 7, strip: 0, list: 900 };
const plan = (room: Partial<CardRoom>) => cardPlan({ ...PHONE, ...room });
/** Where the map's buttons end: 10 under the name, rows of 44 with 6 between. */
const buttonsEnd = (rows: number, nameBottom = PHONE.nameBottom) => nameBottom + 10 + rows * 50 - 6;
/** The top edge of the credit, which stands over the card. */
const creditTop = (height: number, room: Partial<CardRoom> = {}) => {
  const { frame, credit } = { ...PHONE, ...room };
  return frame - 8 - height - 26 - credit;
};

describe("the card's stops", () => {
  it("are four on an upright phone: a line of the legend, a look in, the buttons free, the name free", () => {
    const { stops, rows } = plan({});
    expect(rows).toBe(7);
    expect(stops).toHaveLength(4);
    expect(stops.slice(0, 2)).toEqual([74, 190]);
    expect(creditTop(stops[2])).toBeGreaterThanOrEqual(buttonsEnd(rows) + 10);
    expect(creditTop(stops[3])).toBeGreaterThanOrEqual(PHONE.nameBottom + 10);
  });

  it("begin with the whole time strip where there is one, and look in 72 further", () => {
    expect(plan({ strip: 110 }).stops.slice(0, 2)).toEqual([138, 210]);
  });

  it("never go over what the card holds", () => {
    expect(plan({ list: 250 }).stops).toEqual([74, 190, 278]);
  });

  it("are one for a legend too short to be worth a pull, as high as it is", () => {
    // 28 for the handle goes, 12 of air takes its place.
    expect(plan({ list: 60 }).stops).toEqual([72]);
    expect(plan({ strip: 110, list: 0 }).stops).toEqual([122]);
    expect(plan({ list: 90 }).stops).toEqual([74, 118]);
  });

  it("are never closer together than a pull is worth", () => {
    for (let list = 7; list < 1200; list += 7) {
      for (const strip of [0, 110]) for (const frame of [420, 568, 640, 844, 932]) {
        const { stops } = plan({ list, strip, frame });
        expect(stops.length).toBeGreaterThan(0);
        for (let i = 1; i < stops.length; i++) expect(stops[i] - stops[i - 1], `${list} ${strip} ${frame}`).toBeGreaterThanOrEqual(44);
      }
    }
  });

  it("leave every map button free at each stop under the highest, and the name and the credit at the highest", () => {
    for (const frame of [568, 640, 740, 844, 932]) for (const strip of [0, 110]) for (const nameBottom of [56, 77]) {
      const room = { frame, strip, nameBottom };
      const { stops, rows } = plan(room);
      for (const stop of stops.slice(0, -1)) expect(creditTop(stop, room), `${frame} ${strip} at ${stop}`).toBeGreaterThanOrEqual(buttonsEnd(rows, nameBottom) + 10);
      expect(creditTop(stops.at(-1)!, room)).toBeGreaterThanOrEqual(nameBottom + 10);
    }
  });

  it("say whether the highest lies over the buttons: not where all of the card fits under them", () => {
    expect(plan({}).over).toBe(true);
    // A legend of six lines is a card of two stops that covers nothing.
    expect(plan({ frame: 640, list: 142 })).toMatchObject({ stops: [74, 170], first: 1, over: false });
    expect(plan({ shape: "side", frame: 390 }).over).toBe(false);
  });

  it("are two at the side: a look in, and the height of the screen", () => {
    expect(plan({ shape: "side", frame: 390, strip: 110 }).stops).toEqual([138, 370]);
    expect(plan({ shape: "side", frame: 390, list: 150 }).stops).toEqual([74, 178]);
  });
});

describe("the card at the side of a frame higher than a phone", () => {
  const side = (room: Partial<CardRoom>) => plan({ shape: "side", ...room });

  it("is as high as what it holds, never higher, and opens so", () => {
    // 28 for the handle, then the list, or the time strip over it.
    expect(side({ frame: 800, list: 420 })).toMatchObject({ stops: [74, 448], first: 1, over: false });
    expect(side({ frame: 800, strip: 110, list: 300 })).toMatchObject({ stops: [138, 438], first: 1 });
    // Too short to be worth a pull: no handle, and the air in its place.
    expect(side({ frame: 800, list: 60 }).stops).toEqual([72]);
  });

  it("never ends outside its frame, however much it holds", () => {
    for (const frame of [480, 600, 800, 898]) for (const list of [200, 500, 900, 2000]) {
      const { stops, first } = side({ frame, list });
      expect(stops[first], `${list} in ${frame}`).toBe(Math.min(28 + list, frame - 20));
    }
  });

  it("leaves the map's buttons one column", () => {
    expect(side({ frame: 800, buttons: 4 }).rows).toBe(4);
    expect(side({ frame: 480, buttons: 4 }).rows).toBe(4);
  });
});

describe("the map's buttons", () => {
  it("stand in one column where the height is there, and in more where it is not", () => {
    expect(plan({}).rows).toBe(7);
    expect(plan({ frame: 640, strip: 110 }).rows).toBe(4);
    expect(plan({ shape: "side", frame: 390 }).rows).toBe(4);
    expect(plan({ shape: "side", frame: 320 }).rows).toBe(4);
    expect(plan({ shape: "side", frame: 280 }).rows).toBe(3);
  });

  it("take the whole height of a map without a card", () => {
    expect(cardPlan({ ...PHONE, frame: 640, strip: 0, list: 0 })).toEqual({ rows: 7, stops: [], first: 0, over: false });
  });

  it("are never without a row, however low the frame", () => {
    expect(plan({ frame: 120 }).rows).toBe(1);
  });
});

describe("the notes on what went wrong", () => {
  it.each([
    ["a frame of 400 by 300 with six buttons in a row", { beside: 70, under: 62 }, 42],
    ["an embed of that size with four", { beside: 170, under: 62 }, 42],
    ["one with words enough beside the buttons", { beside: 210, under: 62 }, null],
    ["a phone held upright", { beside: 310, under: 200 }, null],
    ["no room for a line under the buttons either", { beside: 70, under: 50 }, null],
  ])("%s", (_, room, height) => { expect(notesUnder(room)).toBe(height); });
});

describe("where the card comes to rest", () => {
  const stops = [74, 190, 400, 640];

  it("is the look in on every visit, or the one stop there is", () => {
    expect([plan({}).first, plan({ list: 60 }).first]).toEqual([1, 0]);
    expect(plan({ shape: "side", frame: 390 }).first).toBe(1);
  });

  it("is the lowest stop where the one above it lies over the map's buttons", () => {
    for (let frame = 260; frame < 900; frame += 10) for (const strip of [0, 110]) for (const nameBottom of [56, 77]) {
      const room = { frame, strip, nameBottom, buttons: 4 };
      const { stops, first, rows } = plan(room);
      if (first > 0) expect(creditTop(stops[first], room), `${frame} ${strip} ${nameBottom}`).toBeGreaterThanOrEqual(buttonsEnd(rows, nameBottom) + 10);
    }
    expect(plan({ frame: 300, nameBottom: 77, buttons: 4 })).toMatchObject({ rows: 1, first: 0 });
  });

  it("is the nearest stop when the finger lets go slowly", () => {
    expect([80, 131, 133, 300, 519, 521, 640].map((h) => landing(stops, h, 0))).toEqual([0, 0, 1, 2, 2, 3, 3]);
  });

  it("is the next stop on a quick pull, up or down, however short", () => {
    expect(landing(stops, 200, 0.9)).toBe(2);
    expect(landing(stops, 180, -0.9)).toBe(0);
    expect(landing(stops, 390, -0.9)).toBe(1);
  });

  it("is the last stop for a quick pull past it", () => {
    expect([landing(stops, 640, 2), landing(stops, 74, -2)]).toEqual([3, 0]);
  });

  it("steps up on a tap, and from the top back down", () => {
    expect([0, 1, 2, 3].map((at) => afterTap(at, 4, 1))).toEqual([1, 2, 3, 1]);
    expect([0, 1].map((at) => afterTap(at, 2, 1))).toEqual([1, 0]);
    expect([0, 1].map((at) => afterTap(at, 2, 0))).toEqual([1, 0]);
    expect([0, 1, 2].map((at) => afterTap(at, 3, 0))).toEqual([1, 2, 0]);
  });

  it("reads the pull's speed from the finger's last moments", () => {
    const up = [{ y: 700, t: 0 }, { y: 690, t: 100 }, { y: 660, t: 120 }, { y: 630, t: 140 }];
    expect(pullSpeed(up, 141)).toBeCloseTo(1.5, 6);
    // Held still for a while before it let go: no throw, however fast it was.
    expect(pullSpeed(up, 400)).toBe(0);
    expect(pullSpeed([{ y: 700, t: 0 }], 1)).toBe(0);
    expect(pullSpeed([{ y: 600, t: 0 }, { y: 640, t: 20 }], 21)).toBeCloseTo(-2, 6);
  });
});
