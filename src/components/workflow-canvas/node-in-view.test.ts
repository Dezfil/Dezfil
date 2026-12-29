import { describe, expect, it } from "vitest";
import { Glide, PanelMoves, sidewaysBy, type View } from "./node-in-view";

/** The canvas between the pane and an open panel, on the screen. */
const FREE = { left: 484, right: 900 };
const span = (left: number, width: number) => ({ left, right: left + width });
/** Words centred under a tile. */
const under = (tile: { left: number; right: number }, width: number) => span((tile.left + tile.right) / 2 - width / 2, width);

describe("how far the canvas moves for the chosen node", () => {
  it("stays where the tile and its words already stand free, the edges included", () => {
    expect(sidewaysBy(span(600, 104), under(span(600, 104), 160), FREE)).toBe(0);
    expect(sidewaysBy(span(796, 104), span(796, 104), FREE)).toBe(0);
    expect(sidewaysBy(span(484, 104), span(484, 104), FREE)).toBe(0);
  });

  it("moves just enough that the tile's own edge clears the panel", () => {
    expect(sidewaysBy(span(860, 104), span(860, 104), FREE)).toBe(-64);
  });

  it("brings the whole name with it where the name is wider than the tile", () => {
    const tile = span(860, 104);
    expect(sidewaysBy(tile, under(tile, 200), FREE)).toBe(-112);
  });

  it("moves the other way for a tile behind the pane", () => {
    expect(sidewaysBy(span(400, 104), span(400, 104), FREE)).toBe(84);
  });

  it("shows the tile alone where its words are wider than the space", () => {
    const tile = span(860, 104);
    expect(sidewaysBy(tile, under(tile, 500), FREE)).toBe(-64);
  });

  it("stands a tile too wide for the space at its left", () => {
    const narrow = { left: 484, right: 560 };
    expect(sidewaysBy(span(700, 104), span(700, 104), narrow)).toBe(-216);
    expect(sidewaysBy(span(300, 104), span(300, 104), narrow)).toBe(184);
  });
});

const at = (x: number, y = 0, zoom = 1): View => ({ x, y, zoom });
/** A node that must end at a given place, however the canvas stands. */
const to = (x: number) => (from: View) => x - from.x;
const stay = () => 0;

describe("the moves made for an open panel", () => {
  it("makes none for a node that stands free, and closes without one", () => {
    const moves = new PanelMoves();
    expect(moves.follow(at(10), stay)).toBeNull();
    expect(moves.close(at(10))).toBeNull();
  });

  it("goes sideways only, at the same zoom, and back where it began", () => {
    const moves = new PanelMoves();
    expect(moves.follow(at(10, 7, 0.7), () => -60)).toEqual(at(-50, 7, 0.7));
    expect(moves.close(at(-50, 7, 0.7))).toEqual(at(10, 7, 0.7));
  });

  it("goes back to before the first of several moves", () => {
    const moves = new PanelMoves();
    moves.follow(at(0), to(-60));
    expect(moves.follow(at(-60), to(-200))).toEqual(at(-200));
    expect(moves.follow(at(-200), stay)).toBeNull();
    expect(moves.close(at(-200))).toEqual(at(0));
  });

  it.each([
    ["a pan", at(-90)],
    ["a zoom", at(-60, 0, 0.8)],
    ["a pan down", at(-60, 40)],
  ])("stays where %s by the person left it", (_, theirs) => {
    const moves = new PanelMoves();
    moves.follow(at(0), to(-60));
    expect(moves.close(theirs)).toBeNull();
  });

  it("stays theirs after another node was chosen, and still brings that one beside the panel", () => {
    const moves = new PanelMoves();
    moves.follow(at(0), to(-60));
    expect(moves.follow(at(-90), to(-200))).toEqual(at(-200));
    expect(moves.close(at(-200))).toBeNull();
  });

  it("keeps a move of theirs made before the first of its own: that is where it goes back to", () => {
    const moves = new PanelMoves();
    expect(moves.follow(at(0), stay)).toBeNull();
    moves.follow(at(35), to(-60));
    expect(moves.close(at(-60))).toEqual(at(35));
  });

  it("starts afresh with the next panel", () => {
    const moves = new PanelMoves();
    moves.follow(at(0), to(-60));
    moves.close(at(-90));
    moves.follow(at(-90), to(-120));
    expect(moves.close(at(-120))).toEqual(at(-90));
  });

  it("takes back what it moved for a pane that went away, and no more than that", () => {
    const moves = new PanelMoves();
    moves.follow(at(0), to(-60));
    moves.follow(at(-60), to(-400));
    // The panel alone needs 60 from where the canvas began.
    expect(moves.follow(at(-400), to(-60), true)).toEqual(at(-60));
    expect(moves.close(at(-60))).toEqual(at(0));
  });

  it("takes nothing back from a person who moved the canvas", () => {
    const moves = new PanelMoves();
    moves.follow(at(0), to(-400));
    expect(moves.follow(at(-300), stay, true)).toBeNull();
    expect(moves.close(at(-300))).toBeNull();
  });

  it("does not take the frame's change between the two views for a person's move", () => {
    const moves = new PanelMoves();
    moves.follow(at(0), to(-60));
    moves.carried(-438, -16);
    expect(moves.close(at(-498, -16))).toEqual(at(-438, -16));
  });
});

describe("the page's own move while it is under way", () => {
  it("answers with where the canvas is going until it is there", () => {
    const glide = new Glide();
    glide.start(at(0), at(-100), 240, 1000);
    expect(glide.heading(at(-30), 1100)).toEqual(at(-100));
    expect(glide.heading(at(-100), 1240)).toEqual(at(-100));
  });

  it("is over when a person takes hold of the canvas, and does not come back", () => {
    const glide = new Glide();
    glide.start(at(0), at(-100), 240, 1000);
    expect(glide.heading(at(-30, 25), 1100)).toEqual(at(-30, 25));
    expect(glide.heading(at(-30), 1101)).toEqual(at(-30));
    glide.start(at(0), at(-100), 240, 2000);
    expect(glide.heading(at(-30, 0, 1.2), 2100)).toEqual(at(-30, 0, 1.2));
  });

  it("is over after its time: a canvas stopped on the way stands where it stopped", () => {
    const glide = new Glide();
    glide.start(at(0), at(-100), 240, 1000);
    expect(glide.heading(at(-30), 1500)).toEqual(at(-30));
  });

  it("is over where a person stopped it, though the place is on its way", () => {
    const glide = new Glide();
    glide.start({ x: 0, y: 0, zoom: 1 }, { x: -100, y: 0, zoom: 1 }, 240, 0);
    const half = { x: -50, y: 0, zoom: 1 };
    expect(glide.stop(half, 120)).toEqual({ x: -100, y: 0, zoom: 1 });
    expect(glide.heading(half, 121)).toEqual(half);
    expect(glide.stop(half, 122)).toBeNull();
    glide.start(half, { x: -100, y: 0, zoom: 1 }, 240, 200);
    expect(glide.stop({ x: -100, y: 0, zoom: 1 }, 440)).toBeNull();
  });

  it("is none without an animation", () => {
    const glide = new Glide();
    glide.start(at(0), at(-100), 0, 1000);
    expect(glide.heading(at(-30), 1000)).toEqual(at(-30));
  });
});
